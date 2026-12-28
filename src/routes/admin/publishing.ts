import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { FastifyInstance } from 'fastify'
import { Type } from 'typebox'
import { audit, notFound } from '../../app.ts'
import { STATE, STATE_JOIN, linkedPages, lockDraft, pageVersions, publishPages, restoreVersion, unpublishPage } from '../../domain/publishing.ts'
import { toFieldError } from '../../domain/resources.ts'
import { idOf, invalid } from '../common.ts'
import { IdParams } from '../schemas.ts'

const Id = Type.Integer({ minimum: 1, maximum: 2_147_483_647 })
export const PAGES = `SELECT p.id, p.title, p.slug, p.scope, p.position, s.name AS area, ${STATE} FROM pages p LEFT JOIN spaces s ON s.id = p.space_id ${STATE_JOIN}`

/** From the draft to the site: publishing and unpublishing are reserved for administrators. */
export async function publishingRoutes(instance: FastifyInstance) {
  const app = instance.withTypeProvider<TypeBoxTypeProvider>()
  const { db } = app
  const admin = { config: { access: 'admin' as const } }

  // OFFSET 0: without it, PostgreSQL computes the state twice per page, to display it and to sort.
  app.get('/publishing', admin, async () => ({ pages: await db.rows(`SELECT * FROM (${PAGES} OFFSET 0) p ORDER BY state = 'live', scope, position, id`) }))
  app.put('/publishing/:id', { ...admin, schema: { params: IdParams, body: Type.Object({ with: Type.Optional(Type.Array(Id, { maxItems: 1000 })) }) } }, async (request) => {
    const ids = [...new Set([idOf(request), ...request.body.with ?? []])]
    const result = await db.tx(async (q) => {
      await lockDraft(q, 'whole')
      const pages = await q.rows('SELECT id, title FROM pages WHERE id = ANY($1) ORDER BY id', [ids])
      if (pages.length !== ids.length) throw notFound()
      // Nothing is published without the person's consent: another page may contain unfinished work.
      const linked = await linkedPages(q, ids)
      if (!linked.length) await publishPages(q, ids, request.user!.username)
      return { pages, linked }
    })
    if (result.linked.length) return { published: false, linked: result.linked }
    for (const page of result.pages) await audit(request, 'published', page.title)
    return { published: true, linked: [] }
  })
  app.delete('/publishing/:id', { ...admin, schema: { params: IdParams } }, async (request) => {
    const id = idOf(request)
    if (!(await unpublishPage(db, id))) throw notFound()
    await audit(request, 'unpublished', (await db.one('SELECT title FROM pages WHERE id = $1', [id]))?.title)
    return { ok: true }
  })

  app.get('/pages/:id/versions', { schema: { params: IdParams } }, async (request) => {
    const page = await db.one(`${PAGES} WHERE p.id = $1`, [idOf(request)])
    if (!page) throw notFound()
    return { page, versions: await pageVersions(db, page.id) }
  })
  app.post('/pages/:id/restore', { config: { draft: true }, schema: { params: IdParams, body: Type.Object({ version: Type.Optional(Id) }) } }, async (request, reply) => {
    const id = idOf(request)
    try {
      if (!(await db.tx((q) => restoreVersion(q, id, request.body.version ?? 0)))) throw notFound()
    } catch (error) {
      const known = toFieldError(error)
      if (!known) throw error
      return invalid(reply, { [known.field]: known.message })
    }
    await audit(request, 'restored', `pages ${id}`)
    return { ok: true }
  })
}
