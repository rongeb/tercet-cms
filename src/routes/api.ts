import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { HttpError, notFound } from '../app.ts'
import { commentTarget, findPage, isVisible, navigation, pageSections, search, visibleComments, type Page } from '../domain/pages.ts'
import { toText } from '../security/html.ts'
import { CommentsOut, NavOut, PageOut, SearchOut, SlugParams, texts } from './schemas.ts'

/** Only what the requester can see on the site is returned. */
export async function apiRoutes(instance: FastifyInstance) {
  const app = instance.withTypeProvider<TypeBoxTypeProvider>()
  const { db } = app
  const member = (request: FastifyRequest) => {
    if (!request.member) throw new HttpError(401, 'Connexion requise')
    return request.member.space_id
  }
  const nav = async (spaceId: number | null) => ({ data: (await navigation(db, spaceId)).map(({ id, title, slug, position }) => ({ id, title, slug, position })) })
  const detail = async (page: Page | undefined) => {
    if (!page || !isVisible(page)) throw notFound()
    const sections = await pageSections(db, page.id, 'live')
    return { data: { id: page.id, title: page.title, slug: page.slug, sections: sections.map((s) => ({ id: s.id, title: s.title, position: s.position,
      contents: s.contents.map(({ section_id: _s, source_id: _r, ...content }) => content) })) } }
  }
  /** Same rule as on the page: no comment without the comment form and a visible article. */
  const comments = async (page: Page | undefined) => {
    if (!page || !isVisible(page)) throw notFound()
    const shown = page.comment_form && commentTarget(await pageSections(db, page.id, 'live')) ? await visibleComments(db, page.id, 'live') : []
    return { data: shown.map((c) => ({ id: c.id, article_id: c.content_id, name: c.name, company: c.company, body: c.body, created_at: c.created_at })) }
  }
  const find = async (query: unknown, area: Parameters<typeof search>[2]) => ({
    results: (await search(db, String(query ?? '').slice(0, 200), area)).map((r) => ({
      title: r.title, subtitle: r.subtitle, text: toText(r.html).slice(0, 500), updated_at: r.updated_at, page: r.page_title, slug: r.slug, section: r.section_title })),
  })
  const nav200 = { schema: { response: { 200: NavOut } } }
  const page200 = { schema: { params: SlugParams, response: { 200: PageOut } } }
  const comments200 = { schema: { params: SlugParams, response: { 200: CommentsOut } } }
  const limited = { preHandler: app.limit({ max: 30, timeWindow: '1 minute' }), schema: { body: texts('search'), response: { 200: SearchOut } } }

  app.get('/pages', nav200, () => nav(null))
  app.get('/pages/:slug', page200, async (request) => detail(await findPage(db, request.params.slug, null)))
  app.get('/pages/:slug/comments', comments200, async (request) => comments(await findPage(db, request.params.slug, null)))
  app.post('/search', limited, (request) => find(request.body.search, { kind: 'public' }))
  app.get('/space/pages', nav200, async (request) => nav(member(request)))
  app.get('/space/pages/:slug', page200, async (request) => detail(await findPage(db, request.params.slug, member(request))))
  app.get('/space/pages/:slug/comments', comments200, async (request) => comments(await findPage(db, request.params.slug, member(request))))
  app.post('/space/search', limited, async (request) => find(request.body.search, { kind: 'space', spaceId: member(request) }))
}
