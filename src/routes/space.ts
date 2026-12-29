import multipart from '@fastify/multipart'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { Type } from 'typebox'
import { HttpError, audit, notFound, signIn, signOut } from '../app.ts'
import type { Row } from '../db.ts'
import { submitVisitorForm, type FormKind } from '../domain/forms.ts'
import { findPage, firstPage, isVisible, navigation, type Page } from '../domain/pages.ts'
import { pageView } from '../domain/render.ts'
import { parseFields, profileFields, saveRow, toFieldError } from '../domain/resources.ts'
import { msg, siteLabel, siteText, siteTexts } from '../messages.ts'
import { checkPassword, hashPassword, passwordProblem } from '../security/password.ts'
import { randomToken, sha256 } from '../security/tokens.ts'
import { ACCEPTED, UploadError, memberDir } from '../security/uploads.ts'
import { UPLOAD_LIMITS, idOf, receiveFile, sendMemberFile, textField } from './common.ts'
import { loginLimits } from './limits.ts'
import { IdParams, SlugParams, VisitorBody, texts } from './schemas.ts'

const RESET_MINUTES = 30
const profile = profileFields()
const profileTexts = Object.fromEntries(profile.map((f) => [f.name, Type.Optional(Type.String({ maxLength: 1_000 }))]))
const bySpace = { schema: { querystring: texts('myspace') } }

/** Extranet: each client only sees the pages and files of their own space. */
export async function spaceRoutes(instance: FastifyInstance) {
  const app = instance.withTypeProvider<TypeBoxTypeProvider>()
  const { db, config } = app
  const csrf = { preHandler: app.csrfProtection }
  app.addHook('onSend', async (_request, reply) => { reply.header('x-robots-tag', 'noindex, nofollow') })

  const spaceOf = async (token: unknown) => (typeof token === 'string' && token ? db.one('SELECT id, name, token FROM spaces WHERE token = $1', [token]) : undefined)
  const form = (values: Row, errors: Record<string, string> = {}) => profile.map((f) => ({ name: f.name, label: siteLabel(`resources.members.fields.${f.name}`), value: values[f.name] ?? '', error: errors[f.name] && siteText(errors[f.name]!) }))
  const page = (reply: FastifyReply, template: string, data: Row = {}, status = 200) => reply.html(`space/${template}`, { needsCsrf: true, ...data, ...(data.error ? { error: siteText(data.error) } : {}), ...(data.errors ? { errors: siteTexts(data.errors) } : {}) }, status)

  // --- Open access ---
  app.get('/', bySpace, async (request, reply) => {
    if (request.member) return reply.redirect('/portal/home')
    return page(reply, 'login', { space: await spaceOf(request.query.myspace) })
  })
  app.post('/login', { schema: { body: texts('myspace', 'email', 'password') }, preHandler: [...loginLimits(app, 'email'), app.csrfProtection] }, async (request, reply) => {
    const space = await spaceOf(request.body.myspace)
    const email = (request.body.email ?? '').trim()
    const password = (request.body.password ?? '')
    const member = space && await db.one('SELECT id, validated, password_hash FROM members WHERE space_id = $1 AND lower(email) = lower($2)', [space.id, email])
    const valid = await checkPassword(member as never, password)
    if (!valid || !member!.validated) {
      // A pending account is only mentioned to the person who knows the right password.
      const error = valid ? 'Your account has not been approved yet' : 'Wrong e-mail address or password'
      return page(reply, 'login', { space, email, error }, 401)
    }
    await db.run('UPDATE members SET last_login_at = now() WHERE id = $1', [member!.id])
    await signIn(request, { memberId: member!.id })
    return reply.redirect('/portal/home', 303)
  })
  app.post('/logout', csrf, async (request, reply) => {
    await signOut(request, reply)
    return reply.redirect('/', 303)
  })

  app.get('/register', bySpace, async (request, reply) => {
    const space = await spaceOf(request.query.myspace)
    if (!space) throw new HttpError(404, 'Use the registration link sent by the site manager')
    return page(reply, 'register', { space, fields: form({}) })
  })
  const slow = () => app.limit({ max: app.limits.login * 2, timeWindow: '1 hour' })
  app.post('/register', { schema: { body: Type.Object({ ...profileTexts, ...texts('myspace', 'email', 'password', 'confirm').properties }) }, preHandler: [slow(), app.csrfProtection] }, async (request, reply) => {
    const { body } = request
    const space = await spaceOf(body.myspace)
    if (!space) throw notFound()
    const { values, errors } = parseFields(profile, body)
    const email = (body.email ?? '').trim()
    if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email) || email.length > 254) errors.email = msg('email')
    const problem = body.password !== body.confirm ? msg('password.mismatch') : passwordProblem((body.password ?? ''), [email])
    if (problem) errors.password = problem
    if (Object.keys(errors).length) return page(reply, 'register', { space, email, errors, fields: form(body, errors) }, 422)
    // Same response if the address already exists, so as not to reveal the list of clients.
    await db.run(`INSERT INTO members (space_id, email, password_hash, ${profile.map((f) => f.name).join(', ')})
      VALUES ($1, $2, $3, ${profile.map((_, i) => `$${i + 4}`).join(', ')}) ON CONFLICT DO NOTHING`,
      [space.id, email, await hashPassword((body.password ?? '')), ...profile.map((f) => values[f.name])])
    return page(reply, 'notice', { title: 'Request recorded', text: 'You can use your account once the site manager has approved it.' })
  })

  // --- Forgotten password ---
  app.get('/forgot-password', bySpace, async (request, reply) => page(reply, 'forgot', { space: await spaceOf(request.query.myspace) }))
  app.post('/forgot-password', { schema: { body: texts('myspace', 'email') }, preHandler: [slow(), app.csrfProtection] }, async (request, reply) => {
    const space = await spaceOf(request.body.myspace)
    const email = (request.body.email ?? '').trim()
    // Handled after the response: neither the text nor the delay tells whether the account exists.
    if (space) sendReset(space.id, email).catch((error) => request.log.error({ err: error }, 'failed to send the password reset link'))
    return page(reply, 'notice', { title: 'Check your e-mail', text: `If an account matches this address, a link valid for ${RESET_MINUTES} minutes has just been sent.` })
  })
  async function sendReset(spaceId: number, email: string) {
    const member = await db.one('SELECT id, email FROM members WHERE space_id = $1 AND lower(email) = lower($2) AND validated', [spaceId, email])
    if (!member) return
    const token = randomToken()
    await db.run('DELETE FROM password_resets WHERE member_id = $1', [member.id])
    await db.run("INSERT INTO password_resets (token_hash, member_id, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))", [sha256(token), member.id, RESET_MINUTES])
    // The address comes from the configuration, never from the Host header, which the attacker controls.
    await app.mail({ to: member.email, subject: 'Change your password', text: `To choose a new password, open this link (valid for ${RESET_MINUTES} minutes):\n\n${config.PUBLIC_URL}/portal/new-password?token=${token}\n\nIf you did not ask for this, ignore this message.` })
  }
  app.get('/new-password', { schema: { querystring: texts('token') } }, (request, reply) => page(reply.header('referrer-policy', 'no-referrer'), 'reset', { token: request.query.token }))
  app.post('/new-password', { schema: { body: texts('token', 'password', 'confirm') }, preHandler: [slow(), app.csrfProtection] }, async (request, reply) => {
    const token = (request.body.token ?? '')
    const password = (request.body.password ?? '')
    const problem = password !== request.body.confirm ? msg('password.mismatch') : passwordProblem(password)
    if (problem) return page(reply, 'reset', { token, error: problem }, 422)
    const hash = await hashPassword(password)
    const done = await db.tx(async (q) => {
      // DELETE … RETURNING: the link is used only once, even with simultaneous submissions.
      const reset = await q.one('DELETE FROM password_resets WHERE token_hash = $1 AND expires_at > now() RETURNING member_id', [sha256(token)])
      if (!reset) return false
      await q.run('UPDATE members SET password_hash = $1 WHERE id = $2', [hash, reset.member_id])
      await q.run('DELETE FROM sessions WHERE member_id = $1', [reset.member_id])
      return true
    })
    if (!done) return page(reply, 'reset', { token, error: 'This link is no longer valid. Please ask for a new one.' }, 422)
    return page(reply, 'notice', { title: 'Password changed', text: 'You can now sign in with the link to your portal.' })
  })

  // --- Signed-in clients ---
  await app.register(async (scope) => {
    const secured = scope.withTypeProvider<TypeBoxTypeProvider>()
    secured.addHook('onRequest', async (request, reply) => {
      if (request.member) return
      if (request.method !== 'GET') throw new HttpError(401, 'Your session has expired. Please sign in again.')
      return reply.redirect('/portal')
    })
    const show = async (request: FastifyRequest, reply: FastifyReply, target: Page | undefined, extra: Row = {}, status = 200) => {
      if (!target || !isVisible(target)) throw notFound()
      if (target.update_form) return reply.redirect('/portal/my-details')
      const view = await pageView(app, target, 'live', { accept: ACCEPTED.map((e) => `.${e}`).join(','), ...extra })
      const files = target.upload_form ? await db.rows("SELECT id, original_name, status, comment, created_at FROM member_files WHERE member_id = $1 AND status IN ('waiting', 'validated') ORDER BY id DESC", [request.member!.id]) : []
      return reply.html(view.template, { ...view.data, files }, status)
    }
    const own = (request: FastifyRequest, slug: string) => findPage(db, slug, request.member!.space_id)

    secured.get('/home', async (request, reply) => {
      const first = await firstPage(db, request.member!.space_id)
      if (first) return show(request, reply, first)
      return page(reply, 'notice', { title: 'My portal', text: 'No page has been published in your portal yet.' })
    })
    secured.get('/page/:slug', { schema: { params: SlugParams, querystring: texts('sent') } }, async (request, reply) =>
      show(request, reply, await own(request, request.params.slug), ['contact', 'comment'].includes(request.query.sent ?? '') ? { sent: request.query.sent } : {}))

    for (const kind of ['contact', 'comment'] as FormKind[]) {
      secured.post(`/page/:slug/${kind}`, { schema: { params: SlugParams, body: VisitorBody }, preHandler: [app.limit({ max: 10, timeWindow: '10 minutes' }), app.csrfProtection] }, async (request, reply) => {
        const target = await own(request, request.params.slug)
        if (!target || !isVisible(target)) throw notFound()
        const result = await submitVisitorForm(app, target, kind, request.body)
        if (result.ok) return reply.redirect(`/portal/page/${target.slug}?sent=${kind}#form`, 303)
        return show(request, reply, target, { formKind: kind, formErrors: result.errors, formValues: result.values }, 422)
      })
    }

    const info = async (request: FastifyRequest, reply: FastifyReply, values: Row, errors: Record<string, string> = {}, status = 200) =>
      page(reply, 'profile', { fields: form(values, errors), errors, nav: await navigation(db, request.member!.space_id) }, status)
    secured.get('/my-details', (request, reply) => info(request, reply, request.member!))
    secured.post('/my-details', { schema: { body: Type.Object({ ...profileTexts, ...texts('current', 'password', 'confirm').properties }) }, preHandler: [app.limit({ max: 20, timeWindow: '15 minutes' }), app.csrfProtection] }, async (request, reply) => {
      const member = request.member!
      const { values, errors } = parseFields(profile, request.body)
      const password = (request.body.password ?? '')
      if (password) {
        const row = await db.one('SELECT password_hash FROM members WHERE id = $1', [member.id])
        if (!(await checkPassword(row as never, (request.body.current ?? '')))) errors.current = msg('password.current')
        const problem = password !== request.body.confirm ? msg('password.mismatch') : passwordProblem(password, [member.email])
        if (problem) errors.password = problem
      }
      if (Object.keys(errors).length) return info(request, reply, request.body, errors, 422)
      try {
        await saveRow(db, 'members', { ...values, ...(password ? { password_hash: await hashPassword(password) } : {}) }, member.id)
      } catch (error) {
        const known = toFieldError(error)
        if (!known) throw error
        return info(request, reply, request.body, { [known.field]: known.message }, 422)
      }
      if (password) {
        await request.session.regenerate(['memberId', 'startedAt'])
        await db.run("DELETE FROM sessions WHERE member_id = $1 AND data->'__fastifySessionMetadata'->>'generation' <> $2", [member.id, request.session.sessionId])
      }
      return reply.flash('success', 'Your details have been saved').redirect('/portal/my-details', 303)
    })

    secured.get('/files/:id', { schema: { params: IdParams } }, async (request, reply) => {
      const file = await db.one("SELECT * FROM member_files WHERE id = $1 AND member_id = $2 AND status IN ('waiting', 'validated')", [idOf(request), request.member!.id])
      if (!file) throw notFound()
      return sendMemberFile(reply, memberDir(config.STORAGE_DIR), file)
    })
    await secured.register(async (nested) => {
      const upload = nested.withTypeProvider<TypeBoxTypeProvider>()
      await upload.register(multipart, UPLOAD_LIMITS)
      upload.post('/page/:slug/files', { schema: { params: SlugParams }, preHandler: [app.limit({ max: 20, timeWindow: '1 hour' }), app.csrfProtection] }, async (request, reply) => {
        const member = request.member!
        const target = await own(request, request.params.slug)
        if (!target?.upload_form || !isVisible(target)) throw notFound()
        try {
          const { stored, original } = await receiveFile(request, memberDir(config.STORAGE_DIR))
          // Author, address and status come from the signed-in account, never from the form.
          await db.run('INSERT INTO member_files (space_id, member_id, name, original_name, ext, size, thumbnail, comment, author, email) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
            [member.space_id, member.id, stored.name, original, stored.ext, stored.size, stored.thumbnail, textField(request, 'comment', 2000), `${member.first_name} ${member.last_name}`.trim(), member.email])
          await audit(request, 'uploadReceived', original, member.email)
          return reply.flash('success', 'File sent, awaiting approval').redirect(`/portal/page/${target.slug}`, 303)
        } catch (error) {
          if (error instanceof UploadError) return show(request, reply, target, { uploadError: siteText(error.message) }, 422)
          throw error
        }
      })
    })
  })
}
