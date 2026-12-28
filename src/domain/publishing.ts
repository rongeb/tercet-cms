import type { Queryable, Row } from '../db.ts'

/** draft: never published, or unpublished; live: online as is; changed: online, with changes to publish. */
export type PageState = 'draft' | 'live' | 'changed'
export interface PageRef { id: number; title: string }

/**
 * To be called first in any transaction that writes the draft or publishes. Edits proceed together,
 * but a publication or a restore runs alone: it copies several tables, which must not change along the way.
 */
export const lockDraft = (db: Queryable, use: 'edit' | 'whole') =>
  db.run(`SELECT pg_advisory_xact_lock${use === 'edit' ? '_shared' : ''}(hashtext('tercet_draft'))`)

/** To be joined to a query on "pages p". */
export const STATE = "CASE WHEN l.id IS NULL THEN 'draft' WHEN v.data = page_snapshot(p.id) THEN 'live' ELSE 'changed' END AS state"
export const STATE_JOIN = 'LEFT JOIN live_pages l ON l.id = p.id LEFT JOIN page_versions v ON v.id = l.version_id'

/**
 * Online pages to publish together with these ones: a section or a content moved from one to the other
 * (published alone, it would be shown twice or not at all), or one takes the address the other still holds.
 */
export async function linkedPages(db: Queryable, ids: number[]): Promise<PageRef[]> {
  const found: PageRef[] = []
  for (;;) {
    const all = [...ids, ...found.map((p) => p.id)]
    const next = await db.rows<Row & PageRef>(
      `WITH draft AS (SELECT 's' AS kind, id, page_id FROM sections UNION ALL SELECT 'c', c.id, s.page_id FROM contents c JOIN sections s ON s.id = c.section_id),
         live AS (SELECT 's' AS kind, id, page_id FROM live_sections UNION ALL SELECT 'c', c.id, s.page_id FROM live_contents c JOIN live_sections s ON s.id = c.section_id),
         moved AS (SELECT l.page_id AS source, d.page_id AS target FROM live l JOIN draft d USING (kind, id) WHERE l.page_id <> d.page_id),
         linked AS (SELECT source AS id FROM moved WHERE target = ANY($1) UNION SELECT target FROM moved WHERE source = ANY($1)
           UNION SELECT o.id FROM live_pages o JOIN pages p ON p.id = ANY($1) AND p.id <> o.id AND p.slug = o.slug AND p.space_id IS NOT DISTINCT FROM o.space_id)
       SELECT p.id, p.title FROM linked JOIN live_pages USING (id) JOIN pages p USING (id) WHERE p.id <> ALL($1) ORDER BY p.position, p.id`, [all])
    if (!next.length) return found
    found.push(...next)
  }
}

export const publishPages = (db: Queryable, ids: number[], author: string) => db.run('SELECT publish_pages($1, $2)', [ids, author])
/** The draft and the history remain. */
export const unpublishPage = async (db: Queryable, id: number) => (await db.run('DELETE FROM live_pages WHERE id = $1', [id])) > 0

export const pageVersions = (db: Queryable, id: number) => db.rows(
  `SELECT v.id, v.author, v.created_at, l.id IS NOT NULL AS current FROM page_versions v LEFT JOIN live_pages l ON l.version_id = v.id WHERE v.page_id = $1 ORDER BY v.id DESC`, [id])

const PAGE_COLUMNS = ['title', 'slug', 'position', 'scope', 'space_id', 'template', 'contact_form', 'comment_form', 'update_form', 'upload_form']
const CONTENT_COLUMNS = ['type', 'title', 'subtitle', 'html', 'image', 'image2', 'author', 'themes', 'text1', 'text2', 'text3', 'gps', 'position', 'created_at']
const JSON_COLUMNS = ['gps', 'faq', 'sources']
const valuesOf = (row: Row, columns: string[]) => columns.map((c) => (JSON_COLUMNS.includes(c) ? JSON.stringify(row[c]) : row[c]))
const marks = (columns: string[], from: number) => columns.map((_, i) => `$${i + from}`).join(', ')
const same = (columns: string[]) => columns.map((c) => `${c} = excluded.${c}`).join(', ')

/** Replaces a page's draft with a version from the history. Nothing changes online. */
export async function restoreVersion(db: Queryable, pageId: number, versionId: number): Promise<boolean> {
  await lockDraft(db, 'whole')
  const version = await db.one('SELECT data FROM page_versions WHERE id = $1 AND page_id = $2', [versionId, pageId])
  if (!version) return false
  const { page, seo, metas, sections, contents } = version.data as { page: Row; seo: Row | null; metas: Row[]; sections: Row[]; contents: Row[] }

  await db.run(`UPDATE pages SET (${PAGE_COLUMNS.join(', ')}, updated_at) = (${marks(PAGE_COLUMNS, 2)}, now()) WHERE id = $1`, [pageId, ...valuesOf(page, PAGE_COLUMNS)])
  await db.run('DELETE FROM page_seo WHERE page_id = $1', [pageId])
  if (seo) {
    const columns = Object.keys(seo)
    await db.run(`INSERT INTO page_seo (page_id, ${columns.join(', ')}) VALUES ($1, ${marks(columns, 2)})`, [pageId, ...valuesOf(seo, columns)])
  }
  await db.run('DELETE FROM page_metas WHERE page_id = $1', [pageId])
  for (const m of metas) await db.run('INSERT INTO page_metas (page_id, name, value) VALUES ($1, $2, $3)', [pageId, m.name, m.value])

  // An item keeps its number (anchors, comments), unless it is now in another page: it stays there and a copy is created here.
  const sectionIds = new Map<number, number>()
  for (const s of sections) {
    const elsewhere = await db.one('SELECT 1 FROM sections WHERE id = $1 AND page_id <> $2', [s.id, pageId])
    const row = await db.one(`INSERT INTO sections (id, page_id, title, position) VALUES (coalesce($1, nextval(pg_get_serial_sequence('sections', 'id'))::int), $2, $3, $4)
      ON CONFLICT (id) DO UPDATE SET ${same(['title', 'position'])} RETURNING id`, [elsewhere ? null : s.id, pageId, s.title, s.position])
    sectionIds.set(s.id, row!.id)
  }
  const contentIds = new Map<number, number>()
  for (const c of contents) {
    const elsewhere = await db.one('SELECT 1 FROM contents c JOIN sections s ON s.id = c.section_id WHERE c.id = $1 AND s.page_id <> $2', [c.id, pageId])
    const row = await db.one(`INSERT INTO contents (id, section_id, ${CONTENT_COLUMNS.join(', ')}) VALUES (coalesce($1, nextval(pg_get_serial_sequence('contents', 'id'))::int), $2, ${marks(CONTENT_COLUMNS, 3)})
      ON CONFLICT (id) DO UPDATE SET section_id = excluded.section_id, ${same(CONTENT_COLUMNS)}, updated_at = now() RETURNING id`,
      [elsewhere ? null : c.id, sectionIds.get(c.section_id), ...valuesOf(c, CONTENT_COLUMNS)])
    contentIds.set(c.id, row!.id)
  }
  // Done afterwards: the source of a link may be restored after it, or no longer exist.
  for (const c of contents) await db.run('UPDATE contents SET source_id = (SELECT id FROM contents WHERE id = $1) WHERE id = $2', [contentIds.get(c.source_id) ?? c.source_id, contentIds.get(c.id)])
  await db.run('DELETE FROM contents USING sections s WHERE s.id = section_id AND s.page_id = $1 AND contents.id <> ALL($2)', [pageId, [...contentIds.values()]])
  await db.run('DELETE FROM sections WHERE page_id = $1 AND id <> ALL($2)', [pageId, [...sectionIds.values()]])
  return true
}
