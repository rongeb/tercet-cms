import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { Type } from 'typebox'
import { HttpError, audit, notFound, signIn } from '../../app.ts'
import { msg } from '../../messages.ts'
import { isCancelled, isFresh, type Identity, type ProviderKey } from '../../security/identity.ts'
import { randomToken, sha256 } from '../../security/tokens.ts'
import { idOf } from '../common.ts'
import { IdParams, texts } from '../schemas.ts'

const ProviderParams = Type.Object({ provider: Type.String() })
const INVITATION = 'invitation_expires_at'
const refused = () => new HttpError(410, msg('identity.invitation'))

/** Sign-in with Google or Microsoft: start, invitations and linked accounts. */
export async function identityApi(instance: FastifyInstance) {
  const app = instance.withTypeProvider<TypeBoxTypeProvider>()
  const { db, config, identity } = app
  // Feature disabled: these addresses do not exist.
  app.addHook('preHandler', async () => { if (!identity.size) throw notFound() })

  const limited = app.limit({ max: app.limits.login * 6, timeWindow: '15 minutes' })
  const invited = (token: string | undefined) => db.one(
    `SELECT u.id, u.username FROM user_invitations i JOIN users u ON u.id = i.user_id WHERE i.token_hash = $1 AND i.expires_at > now()`, [sha256(token ?? '')])

  // POST: the token never travels in an address, hence never in a log.
  app.post('/invitation', { config: { access: 'public' }, schema: { body: texts('token') }, preHandler: limited }, async (request) => {
    const user = await invited(request.body.token)
    if (!user) throw refused()
    return { username: user.username }
  })
  app.post('/auth/:provider', { config: { access: 'public' }, schema: { params: ProviderParams, body: texts('token') }, preHandler: limited }, async (request) => {
    const provider = identity.get(request.params.provider as ProviderKey)
    if (!provider) throw notFound()
    const { token } = request.body
    if (token && !(await invited(token))) throw refused()
    const { url, attempt } = await provider.start().catch((error) => {
      request.log.error({ err: error, provider: request.params.provider }, 'fournisseur de connexion injoignable ou mal configuré')
      throw new HttpError(502, msg('identity.unavailable'))
    })
    request.session.attempt = { ...attempt, ...(token ? { invitation: sha256(token).toString('hex') } : {}) }
    return { url }
  })

  // --- A user's record, reserved for administrators ---
  const admin = { config: { access: 'admin' as const }, schema: { params: IdParams } }
  const username = async (id: number) => {
    const user = await db.one('SELECT username FROM users WHERE id = $1', [id])
    if (!user) throw notFound()
    return user.username as string
  }
  app.get('/users/:id/identities', admin, async (request) => {
    const id = idOf(request)
    await username(id)
    return {
      identities: await db.rows('SELECT provider, label, linked_at, last_login_at FROM user_identities WHERE user_id = $1 ORDER BY provider', [id]),
      invitation: (await db.one(`SELECT expires_at AS ${INVITATION} FROM user_invitations WHERE user_id = $1 AND expires_at > now()`, [id]))?.[INVITATION] ?? null,
    }
  })
  app.post('/users/:id/invitation', admin, async (request) => {
    const id = idOf(request)
    const name = await username(id)
    const token = randomToken()
    // Only one valid link per account: the new one replaces the old one.
    const row = await db.one(`INSERT INTO user_invitations (user_id, token_hash) VALUES ($1, $2)
      ON CONFLICT (user_id) DO UPDATE SET token_hash = excluded.token_hash, expires_at = excluded.expires_at RETURNING expires_at`, [id, sha256(token)])
    await audit(request, 'invited', name)
    // After "#", the browser sends nothing to the server: no log, no Referer header.
    return { url: `${config.PUBLIC_URL}/admin/invitation#${token}`, expires_at: row!.expires_at }
  })
  app.delete('/users/:id/invitation', admin, async (request) => {
    const id = idOf(request)
    if (await db.run('DELETE FROM user_invitations WHERE user_id = $1', [id])) await audit(request, 'invitationRevoked', await username(id))
    return { ok: true }
  })
  app.delete('/users/:id/identities/:provider', { ...admin, schema: { params: Type.Object({ id: Type.String(), provider: Type.String() }) } }, async (request) => {
    const id = idOf(request)
    const { provider } = request.params
    const name = await username(id)
    await db.tx(async (q) => {
      const { password } = (await q.one('SELECT password_hash IS NOT NULL AS password FROM users WHERE id = $1 FOR UPDATE', [id]))!
      if (!(await q.run('DELETE FROM user_identities WHERE user_id = $1 AND provider = $2', [id, provider]))) throw notFound()
      if (id === request.user!.id && !password && !(await q.one('SELECT 1 FROM user_identities WHERE user_id = $1', [id]))) throw new HttpError(409, msg('identity.last'))
      // The person acting stays signed in; for another account, access is cut immediately.
      if (id !== request.user!.id) await q.run('DELETE FROM sessions WHERE user_id = $1', [id])
    })
    await audit(request, 'identityRemoved', `${name} (${provider})`)
    return { ok: true }
  })
}

class Refusal extends Error {}
const refuse = (code: string) => new Refusal(code)

/** Return from Google or Microsoft. No account is created here: without an invitation, only an already linked account can enter. */
export async function identityCallback(instance: FastifyInstance) {
  const app = instance.withTypeProvider<TypeBoxTypeProvider>()
  const { db, identity } = app

  const known = async ({ issuer, subject, label }: Identity) => {
    const row = await db.one('UPDATE user_identities SET label = $3, last_login_at = now() WHERE issuer = $1 AND subject = $2 RETURNING user_id', [issuer, subject, label])
    if (!row) throw refuse('identity.unknown')
    return row.user_id as number
  }
  const link = (provider: ProviderKey, { issuer, subject, label }: Identity, invitation: string) => db.tx(async (q) => {
    // Deleting the invitation consumes it: two simultaneous returns cannot both use it.
    const used = await q.one('DELETE FROM user_invitations WHERE token_hash = $1 AND expires_at > now() RETURNING user_id', [Buffer.from(invitation, 'hex')])
    if (!used) throw refuse('identity.invitation')
    await q.run('DELETE FROM user_identities WHERE user_id = $1 AND provider = $2', [used.user_id, provider])
    const added = await q.run('INSERT INTO user_identities (user_id, provider, issuer, subject, label, last_login_at) VALUES ($1, $2, $3, $4, $5, now()) ON CONFLICT (issuer, subject) DO NOTHING',
      [used.user_id, provider, issuer, subject, label])
    if (!added) throw refuse('identity.taken')
    await q.run('DELETE FROM sessions WHERE user_id = $1', [used.user_id])
    return used.user_id as number
  })

  const enter = async (request: FastifyRequest, key: string) => {
    const { attempt } = request.session
    // An attempt is used only once, successful or not.
    request.session.attempt = undefined
    const provider = identity.get(key as ProviderKey)
    if (!provider || attempt?.provider !== key || !isFresh(attempt)) throw refuse('identity.expired')
    const identified = await provider.finish(new URL(request.url, 'http://localhost').search, attempt).catch((error) => {
      if (isCancelled(error)) throw refuse('identity.cancelled')
      // Only the code and the message: the details may contain the identity token.
      request.log.warn({ provider: key, code: error?.code, reason: error?.message }, 'connexion externe refusée')
      throw refuse('identity.failed')
    })
    const userId = attempt.invitation ? await link(attempt.provider, identified, attempt.invitation) : await known(identified)
    const user = await db.one('UPDATE users SET last_login_at = now() WHERE id = $1 RETURNING username', [userId])
    if (!user) throw refuse('identity.unknown')
    await signIn(request, { userId, external: true })
    if (attempt.invitation) await audit(request, 'identityLinked', key, user.username)
    await audit(request, 'login', key, user.username)
  }

  app.get('/auth/:provider/callback', { schema: { params: ProviderParams } }, async (request, reply) => {
    reply.header('cache-control', 'no-store').header('referrer-policy', 'no-referrer')
    const invitation = !!request.session.attempt?.invitation
    try {
      await enter(request, request.params.provider)
      return reply.redirect('/admin/', 303)
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      if (identity.size) await audit(request, 'loginRefused', request.params.provider.slice(0, 20))
      return reply.redirect(`/admin/${invitation ? 'invitation' : 'login'}?problem=${error.message}`, 303)
    }
  })
}
