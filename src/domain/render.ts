import type { FastifyInstance } from 'fastify'
import type { Config } from '../config.ts'
import type { Queryable, Row } from '../db.ts'
import { issueFormToken } from '../security/tokens.ts'
import { buildHead, lastModified, loadSeo, loadSettings, pageUrl, type Entry } from '../seo/model.ts'
import { pageTemplates } from '../view.ts'
import { commentTarget, firstPage, isVisible, navigation, pageMetas, pageSections, visibleComments, withShortcuts, type Page, type Source } from './pages.ts'

/** Menu as it would be if this page's draft were published. */
function withDraft(nav: Page[], page: Page): Page[] {
  const others = nav.filter((p) => p.id !== page.id)
  return (page.position >= 0 ? [...others, page] : others).sort((a, b) => a.position - b.position || a.id - b.id)
}

/** Data shared by the public display, the extranet, the preview and the SEO audit (the last two read the draft). */
export async function pageView({ db, config }: { db: Queryable; config: Config }, page: Page, source: Source, extra: Row = {}) {
  const [settings, seo, sections, liveNav, metas, liveHome, comments] = await Promise.all([
    loadSettings(db), loadSeo(db, page.id, source), pageSections(db, page.id, source), navigation(db, page.space_id),
    pageMetas(db, page.id, source),
    firstPage(db, null), page.comment_form ? visibleComments(db, page.id, source) : [],
  ])
  const nav = source === 'draft' ? withDraft(liveNav, page) : liveNav
  const home = source === 'draft' && page.scope === 'public' ? nav[0] : liveHome
  const isHome = home?.id === page.id
  const head = buildHead({ page, seo, settings, sections, publicUrl: config.PUBLIC_URL, isHome, metas })
  if (extra.preview || page.scope === 'private' || !isVisible(page)) head.robots = 'noindex, nofollow'
  const template = pageTemplates(page.scope).includes(page.template) ? page.template : 'default'
  return {
    template: `${page.scope === 'public' ? 'site' : 'space'}/pages/${template}`,
    modified: lastModified(page, seo, sections), seo, settings, head,
    data: { page, head, sections: await withShortcuts(db, page, sections), nav, homeSlug: home?.slug, comments, commentTarget: commentTarget(sections), base: page.scope === 'private' ? '/espace/page/' : '/', formToken: issueFormToken(config.SESSION_SECRET), ...extra },
  }
}

export async function publicEntries(app: FastifyInstance): Promise<Entry[]> {
  const rows = await app.db.rows(
    `SELECT p.slug, coalesce(nullif(q.title, ''), p.title) AS title, coalesce(nullif(q.summary, ''), q.description, '') AS summary, coalesce(q.in_llms, true) AS in_llms,
       greatest(p.updated_at, q.updated_at, max(c.updated_at)) AS modified
     FROM live_pages p LEFT JOIN live_page_seo q ON q.page_id = p.id LEFT JOIN live_sections s ON s.page_id = p.id AND s.position >= 0
       LEFT JOIN live_contents c ON c.section_id = s.id AND c.position >= 0
     WHERE p.scope = 'public' AND p.position >= 0 AND NOT coalesce(q.noindex, false)
     GROUP BY p.id, q.page_id ORDER BY p.position, p.id`)
  const home = await firstPage(app.db, null)
  return rows.map((r) => ({ url: pageUrl(app.config.PUBLIC_URL, r as { slug: string }, home?.slug === r.slug), title: r.title, summary: r.summary, modified: r.modified.toISOString(), inLlms: r.in_llms }))
}
