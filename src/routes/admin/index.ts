import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { Type } from 'typebox'
import { HttpError, audit, notFound, signIn, signOut } from '../../app.ts'
import { LOCALES } from '../../config.ts'
import { excerpt, pageSections, search, type Page } from '../../domain/pages.ts'
import { RESOURCES } from '../../domain/resources.ts'
import { msg } from '../../messages.ts'
import { toText } from '../../security/html.ts'
import { checkPassword, hashPassword, passwordProblem } from '../../security/password.ts'
import { idOf, invalid } from '../common.ts'
import { loginLimits } from '../limits.ts'
import { IdParams, SessionOut, texts } from '../schemas.ts'
import { lockDraft } from '../../domain/publishing.ts'
import { identityApi } from './identity.ts'
import { fileRoutes, memberFileRoutes } from './files.ts'
import { PAGES, publishingRoutes } from './publishing.ts'
import { registerResource } from './resources.ts'
import { seoRoutes } from './seo.ts'

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Right required by an /admin/api route. When not specified: signed-in user. */
    access?: 'public' | 'user' | 'admin'
    /** Usable with a temporary password. */
    provisional?: boolean
    /** Only touches the draft: the public page cache is kept. */
    draft?: boolean
  }
}

const Places = Type.Optional(Type.Array(Type.Object({ id: Type.Integer({ minimum: 1, maximum: 2_147_483_647 }), position: Type.Integer({ minimum: -1_000_000, maximum: 1_000_000 }) }), { maxItems: 5000 }))

/** JSON API of the Vue interface. Rights are required by default: a forgotten route is closed, not open. */
export async function adminApi(instance: FastifyInstance) {
  const app = instance.withTypeProvider<TypeBoxTypeProvider>()
  const { db, config } = app

  // Runs before the body is read: a visitor who is not signed in cannot send anything.
  app.addHook('onRequest', async (request) => {
    const { access = 'user', provisional } = request.routeOptions.config
    if (access === 'public') return
    if (!request.user) throw new HttpError(401, msg('unauthenticated'))
    if (request.user.must_change_password && !provisional) throw new HttpError(403, msg('passwordChange'))
    if (access === 'admin' && request.user.role !== 'admin') throw new HttpError(403, msg('forbidden'))
  })
  app.addHook('preHandler', async (request, reply) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      await new Promise<void>((resolve, reject) => app.csrfProtection(request, reply, (error?: Error) => (error ? reject(error) : resolve())))
    }
  })
  app.addHook('onSend', async (request, reply) => {
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store')
    // Emptied before the response: the person saving sees the result on the site at once.
    if (request.user && !request.routeOptions.config.draft && reply.statusCode < 400 && request.method !== 'GET' && request.method !== 'HEAD') app.pageCache.flush()
  })

  // --- Session ---
  const session200 = { response: { 200: SessionOut } }
  const session = (request: FastifyRequest, reply: FastifyReply) => ({
    user: request.user && { id: request.user.id, username: request.user.username, role: request.user.role, locale: request.user.locale, mustChangePassword: request.user.must_change_password, hasPassword: request.user.has_password },
    providers: [...app.identity.keys()], csrf: reply.generateCsrf(), defaultLocale: config.ADMIN_LOCALE,
  })
  app.get('/session', { config: { access: 'public' }, schema: session200 }, async (request, reply) => session(request, reply))
  app.post('/login', { config: { access: 'public' }, schema: { ...session200, body: texts('username', 'password') }, preHandler: loginLimits(app, 'username') }, async (request, reply) => {
    const username = (request.body.username ?? '').trim()
    const password = request.body.password ?? ''
    const user = await db.one('SELECT id, username, role, locale, password_hash FROM users WHERE lower(username) = lower($1)', [username])
    if (!(await checkPassword(user as never, password))) {
      await audit(request, 'loginRefused', '', username)
      throw new HttpError(401, msg('credentials'))
    }
    // A password that has become too weak for the current rules must be replaced before any other access.
    const row = await db.one('UPDATE users SET last_login_at = now(), must_change_password = must_change_password OR $1 WHERE id = $2 RETURNING must_change_password',
      [!!passwordProblem(password, [user!.username]), user!.id])
    await signIn(request, { userId: user!.id })
    request.user = { id: user!.id, username: user!.username, role: user!.role, locale: user!.locale, must_change_password: row!.must_change_password, has_password: true }
    await audit(request, 'login')
    return session(request, reply)
  })
  app.post('/logout', { config: { provisional: true } }, async (request, reply) => {
    await audit(request, 'logout')
    await signOut(request, reply)
    return { ok: true }
  })

  // --- My account ---
  app.put('/account/password', { config: { provisional: true }, schema: { ...session200, body: texts('current', 'password', 'confirm') }, preHandler: app.limit({ max: 10, timeWindow: '15 minutes' }) }, async (request, reply) => {
    const user = request.user!
    const { current = '', password = '', confirm = '' } = request.body
    const row = await db.one('SELECT password_hash FROM users WHERE id = $1', [user.id])
    if (!(await checkPassword(row as never, current))) return invalid(reply, { current: msg('password.current') })
    if (password !== confirm) return invalid(reply, { confirm: msg('password.mismatch') })
    const problem = password === current ? msg('password.same') : passwordProblem(password, [user.username])
    if (problem) return invalid(reply, { password: problem })
    await db.run('UPDATE users SET password_hash = $1, must_change_password = false WHERE id = $2', [await hashPassword(password), user.id])
    // The other open sessions are closed; this one is renewed and saved again at the end of the request.
    await request.session.regenerate(['userId', 'startedAt'])
    await db.run("DELETE FROM sessions WHERE user_id = $1 AND data->'__fastifySessionMetadata'->>'generation' <> $2", [user.id, request.session.sessionId])
    await audit(request, 'passwordChanged')
    request.user = { ...user, must_change_password: false }
    return session(request, reply)
  })
  app.put('/account/locale', { config: { provisional: true }, schema: { body: texts('locale') } }, async (request, reply) => {
    const locale = LOCALES.find((l) => l === request.body.locale)
    if (!locale) return invalid(reply, { locale: msg('choice') })
    await db.run('UPDATE users SET locale = $1 WHERE id = $2', [locale, request.user!.id])
    return { ok: true }
  })

  await app.register(identityApi)

  // --- Dashboard ---
  app.get('/dashboard', async () => ({
    counts: await db.one(`SELECT (SELECT count(*)::int FROM comments WHERE status = 'pending') AS comments,
      (SELECT count(*)::int FROM member_files WHERE status = 'waiting') AS uploads, (SELECT count(*)::int FROM members WHERE NOT validated) AS members`),
    pages: await db.rows(`${PAGES} ORDER BY p.scope, p.space_id, p.position, p.id`),
  }))

  for (const resource of RESOURCES) registerResource(app, resource)

  // --- Page layout ---
  app.get('/arrangement', { schema: { querystring: texts('page') } }, async (request) => {
    const pages = await db.rows<Page>(`${PAGES} ORDER BY p.scope, p.space_id, p.position, p.title`)
    const page = pages.find((p) => String(p.id) === request.query.page) ?? pages[0]
    const sections = page ? await pageSections(db, page.id, 'draft', true) : []
    return { pages, page: page ?? null, sections: sections.map((s) => ({ id: s.id, title: s.title, position: s.position, contents: s.contents.map((c) => ({ id: c.id, title: c.title, type: c.type, position: c.position })) })) }
  })
  app.put('/arrangement/:id', { config: { draft: true }, schema: { params: IdParams, body: Type.Object({ sections: Places, contents: Places }) } }, async (request) => {
    const pageId = idOf(request)
    const { sections = [], contents = [] } = request.body
    await db.tx(async (q) => {
      await lockDraft(q, 'edit')
      for (const { id, position } of sections) await q.run('UPDATE sections SET position = $1 WHERE id = $2 AND page_id = $3', [position, id, pageId])
      for (const { id, position } of contents) await q.run('UPDATE contents SET position = $1 WHERE id = $2 AND section_id IN (SELECT id FROM sections WHERE page_id = $3)', [position, id, pageId])
      if (!(await q.run('UPDATE pages SET updated_at = now() WHERE id = $1', [pageId]))) throw notFound()
    })
    await audit(request, 'arranged', `pages ${pageId}`)
    return { ok: true }
  })

  // --- Administrators ---
  const admin = { config: { access: 'admin' as const } }
  app.get('/audit', admin, async () => ({ rows: await db.rows('SELECT * FROM audit_log ORDER BY id DESC LIMIT 500') }))
  app.get('/cache', admin, async () => ({ enabled: app.pageCache.enabled, connected: app.pageCache.connected, pages: app.pageCache.size }))
  app.delete('/cache', admin, async (request) => {
    // The notification also reaches the other servers.
    await db.run("SELECT pg_notify('site_changed', '')")
    await audit(request, 'cacheCleared')
    return { ok: true }
  })

  app.get('/search', { schema: { querystring: texts('q') } }, async (request) => {
    const q = (request.query.q ?? '').slice(0, 200)
    return { results: (await search(db, q, { kind: 'all' })).map((r) => ({ id: r.id, title: r.title, visible: r.visible, page: r.page_title, section: r.section_title, extract: excerpt(toText(r.html), q) })) }
  })

  await app.register(publishingRoutes)
  await app.register(fileRoutes)
  await app.register(memberFileRoutes, { prefix: '/uploads' })
  await app.register(seoRoutes, { prefix: '/seo' })
}
