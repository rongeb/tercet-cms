import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import fastifyStatic from '@fastify/static'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { HttpError, notFound } from '../../app.ts'
import { ROOT } from '../../config.ts'
import type { Row } from '../../db.ts'
import { draftPage } from '../../domain/pages.ts'
import { pageView } from '../../domain/render.ts'
import { RESOURCES, submitForm } from '../../domain/resources.ts'
import { msg } from '../../messages.ts'
import { idOf } from '../common.ts'
import { FlatBody, IdParams } from '../schemas.ts'
import { identityCallback } from './identity.ts'

const DIST = resolve(ROOT, 'dist-admin')
// A content of 500,000 characters grows once encoded in a form.
const PREVIEW_LIMIT = 8 * 1024 * 1024

/** Files of the Vue interface, without a session. Their name contains a hash: they are kept for a year. */
export async function adminAssets(app: FastifyInstance) {
  await app.register(fastifyStatic, { root: resolve(DIST, 'files'), prefix: '/admin-assets/files/', index: false, decorateReply: false, maxAge: '365d', immutable: true })
}

/** Preview of a page, draft included, and home page of the Vue interface for every other address. */
export async function adminShell(instance: FastifyInstance) {
  const app = instance.withTypeProvider<TypeBoxTypeProvider>()
  await app.register(identityCallback)
  const signedIn = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user) return reply.redirect('/admin/login', 303)
    if (request.user.must_change_password) return reply.redirect('/admin/account', 303)
  }
  app.get('/seo/preview/:id', { onRequest: signedIn, schema: { params: IdParams } }, async (request, reply) => {
    const page = await draftPage(app.db, idOf(request))
    if (!page) throw notFound()
    const view = await pageView(app, page, 'draft', { preview: 'saved', files: [] })
    return reply.html(view.template, view.data)
  })

  /** Preview of an unsaved form: the page is computed in a transaction, which is then rolled back. */
  const csrf = async (request: FastifyRequest, reply: FastifyReply) => {
    await new Promise<void>((done, fail) => app.csrfProtection(request, reply, (error?: Error) => (error ? fail(error) : done())))
  }
  for (const resource of RESOURCES) {
    const { key, previewPage } = resource
    if (!previewPage) continue
    const show = async (request: FastifyRequest, reply: FastifyReply, id?: number) => {
      const outcome = await submitForm(app.db, resource, { body: request.body as Row, id, actorId: request.user!.id }, 'dryRun', async (q, saved) => {
        const page = await draftPage(q, (await q.one(previewPage, [saved]))?.id ?? 0)
        if (!page) throw notFound()
        return pageView({ db: q, config: app.config }, page, 'draft', { preview: 'unsaved', files: [] })
      })
      // Already checked by the interface: this case implies a change between the two submissions.
      if ('errors' in outcome) throw new HttpError(422, Object.values(outcome.errors)[0]!)
      return reply.html(outcome.result.template, outcome.result.data)
    }
    const guards = { onRequest: signedIn, preHandler: csrf, bodyLimit: PREVIEW_LIMIT }
    app.post(`/preview/${key}`, { ...guards, schema: { body: FlatBody } }, async (request, reply) => show(request, reply))
    app.post(`/preview/${key}/:id`, { ...guards, schema: { params: IdParams, body: FlatBody } }, async (request, reply) => show(request, reply, idOf(request)))
  }
  const shell = async (request: { url: string }) => {
    if (request.url.startsWith('/admin/api/')) throw notFound()
    // The page contains no data: the API checks the rights on every call.
    return readFile(resolve(DIST, 'index.html'), 'utf8').catch(() => { throw new HttpError(503, msg('uiMissing')) })
  }
  for (const url of ['/', '/*']) {
    app.get(url, async (request, reply) => {
      const body = await shell(request)
      return reply.header('cache-control', 'no-cache').type('text/html; charset=utf-8').send(body)
    })
  }
}
