import type { Queryable, Row } from '../db.ts'

export interface Content extends Row {
  id: number; section_id: number; type: string; position: number; title: string; subtitle: string; html: string; image: string; image2: string
  author: string; themes: string; text1: string; text2: string; text3: string; gps: unknown; created_at: Date; updated_at: Date
}
export interface Section { id: number; page_id: number; title: string; position: number; contents: Content[] }
export interface Page extends Row { id: number; title: string; slug: string; scope: 'public' | 'private'; space_id: number | null; template: string; published: boolean; position: number }

/** Address of a content within its page. */
export const contentUrl = (c: Row) => `${c.scope === 'private' ? '/portal/page/' : '/'}${c.slug}#content-${c.id}`

/** A negative position hides the item. */
export const isVisible = (page: Page) => page.published && page.position >= 0

/**
 * Two sets of tables of the same shape: the draft, reserved for the back office, and the online version ("live_"),
 * the only one that visitors, the extranet and the API see.
 */
export type Source = 'draft' | 'live'
const TABLES = { draft: '', live: 'live_' } as const
const PAGE = {
  draft: 'SELECT p.*, EXISTS (SELECT FROM live_pages l WHERE l.id = p.id) AS published FROM pages p',
  live: 'SELECT p.*, true AS published FROM live_pages p',
}
const PAGE_ORDER = 'ORDER BY position, id'

export const draftPage = (db: Queryable, id: number) => db.one<Page>(`${PAGE.draft} WHERE p.id = $1`, [id])
export const draftPublicPages = (db: Queryable) => db.rows<Page>(`${PAGE.draft} WHERE p.scope = 'public' ORDER BY p.position, p.id`)

export const findPage = (db: Queryable, slug: string, spaceId: number | null) =>
  db.one<Page>(`${PAGE.live} WHERE slug = $1 AND space_id IS NOT DISTINCT FROM $2`, [slug, spaceId])

export const firstPage = (db: Queryable, spaceId: number | null) =>
  db.one<Page>(`${PAGE.live} WHERE space_id IS NOT DISTINCT FROM $1 AND position >= 0 AND NOT (scope = 'private' AND update_form) ${PAGE_ORDER} LIMIT 1`, [spaceId])

export const navigation = (db: Queryable, spaceId: number | null) =>
  db.rows<Page>(`SELECT id, title, slug, position, update_form FROM live_pages WHERE space_id IS NOT DISTINCT FROM $1 AND position >= 0 ${PAGE_ORDER}`, [spaceId])

export async function pageSections(db: Queryable, pageId: number, source: Source, includeHidden = false): Promise<Section[]> {
  const hidden = includeHidden ? '' : 'AND position >= 0'
  const sections = await db.rows<Section>(`SELECT * FROM ${TABLES[source]}sections WHERE page_id = $1 ${hidden} ORDER BY position, id`, [pageId])
  const contents = await db.rows<Content>(
    `SELECT id, section_id, type, source_id, title, subtitle, html, image, image2, author, themes, text1, text2, text3, gps, position, created_at, updated_at
     FROM ${TABLES[source]}contents WHERE section_id = ANY($1) ${hidden} ORDER BY position, id`, [sections.map((s) => s.id)])
  return sections.map((section) => ({ ...section, contents: contents.filter((c) => c.section_id === section.id) }))
}

/** Shortcut from each link to its original, if the visitor of this page can see it online. */
export async function withShortcuts(db: Queryable, page: Page, sections: Section[]): Promise<Section[]> {
  const ids = sections.flatMap((s) => s.contents).filter((c) => c.type === 'link' && c.source_id).map((c) => c.source_id as number)
  if (!ids.length) return sections
  const targets = new Map((await db.rows(
    `SELECT c.id, p.slug, p.scope, p.title FROM live_contents c JOIN live_sections s ON s.id = c.section_id JOIN live_pages p ON p.id = s.page_id
     WHERE c.id = ANY($1) AND c.position >= 0 AND s.position >= 0 AND p.position >= 0 AND (p.scope = 'public' OR p.space_id = $2)`, [ids, page.space_id])).map((t) => [t.id, t]))
  return sections.map((s) => ({ ...s, contents: s.contents.map((c) => {
    const target = c.type === 'link' ? targets.get(c.source_id) : undefined
    return target ? { ...c, shortcut: contentUrl(target), shortcutPage: target.title } : c
  }) }))
}

export const pageMetas = (db: Queryable, pageId: number, source: Source) =>
  db.rows<{ name: string; value: string }>(`SELECT name, value FROM ${TABLES[source]}page_metas WHERE page_id = $1 ORDER BY id`, [pageId])

/** Published comments of the page's visible articles. The authors' e-mail addresses are never read here. */
export const visibleComments = (db: Queryable, pageId: number, source: Source) => db.rows(
  `SELECT c.id, c.name, c.company, c.body, c.created_at, c.content_id FROM comments c
   JOIN ${TABLES[source]}contents ct ON ct.id = c.content_id JOIN ${TABLES[source]}sections s ON s.id = ct.section_id
   WHERE s.page_id = $1 AND c.status = 'visible' AND s.position >= 0 AND ct.position >= 0 ORDER BY c.created_at, c.id`, [pageId])

/** The comment is attached to the first visible article of the page. */
export const commentTarget = (sections: Section[]) => sections.flatMap((s) => s.contents).find((c) => c.type === 'blog')?.id

export type SearchArea = { kind: 'public' } | { kind: 'space'; spaceId: number } | { kind: 'all' }

/** Full-text search in English; a result must contain at least one of the words. */
export async function search(db: Queryable, query: string, area: SearchArea) {
  const words = query.normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1).slice(0, 10)
  if (!words.length) return []
  const params: unknown[] = [words]
  // Only the back-office search reads the draft.
  const t = TABLES[area.kind === 'all' ? 'draft' : 'live']
  let filter = ''
  if (area.kind === 'public') filter = "AND p.scope = 'public' AND p.position >= 0 AND s.position >= 0 AND c.position >= 0"
  if (area.kind === 'space') {
    params.push(area.spaceId)
    filter = 'AND p.space_id = $2 AND p.position >= 0 AND s.position >= 0 AND c.position >= 0'
  }
  // The contents are searched first, apart from the joins ("OFFSET 0" keeps PostgreSQL from merging the two levels), so
  // that it can use the full-text index: an "OR" on the titles of the joined tables would make it read every content.
  return db.rows(
    `WITH q AS (SELECT string_agg(t::text, ' | ')::tsquery AS query FROM (SELECT plainto_tsquery('english', w) AS t FROM unnest($1::text[]) w) x WHERE t::text <> '')
     SELECT c.id, c.type, c.title, c.subtitle, c.html, c.updated_at, s.title AS section_title, p.id AS page_id, p.title AS page_title,
       p.slug, p.scope, p.space_id, EXISTS (SELECT FROM live_contents lc JOIN live_sections ls ON ls.id = lc.section_id JOIN live_pages lp ON lp.id = ls.page_id
         WHERE lc.id = c.id AND lc.position >= 0 AND ls.position >= 0 AND lp.position >= 0) AS visible
     FROM q, (SELECT * FROM ${t}contents WHERE search @@ (SELECT query FROM q) OR section_id = ANY (ARRAY(
         SELECT st.id FROM q, ${t}sections st JOIN ${t}pages pt ON pt.id = st.page_id
          WHERE to_tsvector('english', st.title || ' ' || pt.title) @@ q.query)) OFFSET 0) c
       JOIN ${t}sections s ON s.id = c.section_id JOIN ${t}pages p ON p.id = s.page_id
     WHERE true ${filter}
     ORDER BY ts_rank(c.search, q.query) DESC, p.position, s.position, c.position LIMIT 50`, params)
}

/** Short excerpt centred on the first word found. */
export function excerpt(text: string, query: string, length = 200): string {
  const lower = text.toLowerCase()
  const hits = query.toLowerCase().split(/\s+/).filter((w) => w.length > 1).map((w) => lower.indexOf(w)).filter((i) => i >= 0)
  const start = hits.length ? Math.max(0, Math.min(...hits) - 60) : 0
  return `${start > 0 ? '…' : ''}${text.slice(start, start + length)}${text.length > start + length ? '…' : ''}`
}
