import type { FastifyInstance } from 'fastify'
import { notFound } from '../app.ts'
import { publicEntries } from '../domain/render.ts'
import { llmsTxt, loadSettings, robotsTxt, sitemapXml } from '../seo/model.ts'

/** Files read by search engines and generative engines. */
export async function discoveryRoutes(app: FastifyInstance) {
  const text = 'text/plain; charset=utf-8'
  app.get('/robots.txt', async (_request, reply) => reply.type(text).send(robotsTxt(await loadSettings(app.db), app.config.PUBLIC_URL)))
  app.get('/sitemap.xml', async (_request, reply) => {
    const { indexable } = await loadSettings(app.db)
    return reply.type('application/xml; charset=utf-8').send(sitemapXml(indexable ? await publicEntries(app) : []))
  })
  app.get('/llms.txt', async (_request, reply) => {
    const settings = await loadSettings(app.db)
    if (!settings.llms_enabled || !settings.indexable) throw notFound()
    return reply.type(text).send(llmsTxt(settings, await publicEntries(app)))
  })
}
