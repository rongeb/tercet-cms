import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { notFound } from '../app.ts'
import type { Row } from '../db.ts'
import { submitVisitorForm, type FormKind } from '../domain/forms.ts'
import { excerpt, findPage, firstPage, isVisible, navigation, search, type Page } from '../domain/pages.ts'
import { pageView } from '../domain/render.ts'
import { toText } from '../security/html.ts'
import { issueFormToken, randomToken } from '../security/tokens.ts'
import { loadSettings } from '../seo/model.ts'
import { SlugParams, VisitorBody, texts } from './schemas.ts'

/** Public site. No session or cookie is created for a visitor. */
export async function siteRoutes(instance: FastifyInstance) {
  const app = instance.withTypeProvider<TypeBoxTypeProvider>()
  const { db, config, pageCache } = app
  // Unpredictable marker, replaced on sending by a fresh form token.
  const formMark = randomToken()

  const visible = (page: Page | undefined) => {
    if (!page || !isVisible(page)) throw notFound()
    return page
  }
  const fresh = async (reply: FastifyReply, page: Page | undefined, extra: Row, status = 200) => {
    const view = await pageView(app, visible(page), 'live', extra)
    return reply.header('cache-control', 'no-cache').html(view.template, view.data, status)
  }

  async function show(request: FastifyRequest, reply: FastifyReply, sent: string | undefined, key: string, find: () => Promise<Page | undefined>) {
    if (sent === 'contact' || sent === 'comment') return fresh(reply, await find(), { sent })
    let entry = await pageCache.get(key)
    if (!entry) {
      const { generation } = pageCache
      const view = await pageView(app, visible(await find()), 'live', { formToken: formMark })
      const body = await app.liquid.renderFile(view.template, { ...view.data, path: key, csrf: '', user: null, member: null })
      entry = await pageCache.set(key, body, generation)
    }
    reply.header('cache-control', 'no-cache').type('text/html; charset=utf-8')
    if (entry.body.includes(formMark)) return reply.send(entry.body.replaceAll(formMark, issueFormToken(config.SESSION_SECRET)))
    reply.header('etag', entry.etag)
    const known = String(request.headers['if-none-match'] ?? '').split(',').map((tag) => tag.trim().replace(/^W\//, ''))
    return known.includes(entry.etag.replace(/^W\//, '')) ? reply.status(304).send() : reply.send(entry.body)
  }

  const querystring = texts('envoye')
  app.get('/', { schema: { querystring } }, (request, reply) => show(request, reply, request.query.envoye, '/', () => firstPage(db, null)))
  app.get('/:slug', { schema: { params: SlugParams, querystring } }, (request, reply) =>
    show(request, reply, request.query.envoye, `/${request.params.slug}`, () => findPage(db, request.params.slug, null)))

  for (const [path, kind] of [['contact', 'contact'], ['commentaire', 'comment']] as [string, FormKind][]) {
    app.post(`/:slug/${path}`, { schema: { params: SlugParams, body: VisitorBody }, preHandler: app.limit({ max: 10, timeWindow: '10 minutes' }) }, async (request, reply) => {
      const page = visible(await findPage(db, request.params.slug, null))
      const result = await submitVisitorForm(app, page, kind, request.body)
      if (result.ok) return reply.redirect(`/${page.slug}?envoye=${kind}#formulaire`, 303)
      return fresh(reply, page, { formKind: kind, formErrors: result.errors, formValues: result.values }, 422)
    })
  }

  app.get('/recherche', { schema: { querystring: texts('q') }, preHandler: app.limit({ max: 30, timeWindow: '1 minute' }) }, async (request, reply) => {
    const q = (request.query.q ?? '').slice(0, 200)
    const results = (await search(db, q, { kind: 'public' })).map((r) => ({ title: r.title || r.page_title, page: r.page_title, slug: r.slug, extract: excerpt(toText(r.html), q) }))
    const settings = await loadSettings(db)
    return reply.html('site/search', { q, results, nav: await navigation(db, null), head: { lang: settings.lang, title: `Recherche – ${settings.site_name}`, siteName: settings.site_name, robots: 'noindex, follow' } })
  })
}
