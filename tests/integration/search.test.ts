import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { initDatabase } from '../../src/database.ts'
import type { Db, Queryable } from '../../src/db.ts'
import { search, type SearchArea } from '../../src/domain/pages.ts'
import { publishPages } from '../../src/domain/publishing.ts'
import { add, addPage, freshDb } from './helpers.ts'

let db: Db
let drop: () => Promise<void>
let space: number
const titles = async (query: string, area: SearchArea = { kind: 'public' }) => (await search(db, query, area)).map((r) => r.title)

beforeAll(async () => {
  ;({ db, drop } = await freshDb())
  await initDatabase(db, { data: false })
  space = await add(db, 'spaces', { name: 'Clients', token: 'jeton' })
  const page = async (row: { slug: string; title: string; position: number; scope?: string; space_id?: number }, section: string, title: string, html: string) => {
    const made = await addPage(db, { ...row, published: false })
    await db.run('UPDATE sections SET title = $1 WHERE id = $2', [section, made.section])
    await db.run('UPDATE contents SET title = $1, html = $2 WHERE id = $3', [title, html, made.content])
    return made
  }
  const calendar = await page({ slug: 'calendar', title: 'Harvest calendar', position: 1 }, 'Year', 'Almanac', '<p>Month by month</p>')
  const visit = await page({ slug: 'visit', title: 'Visit', position: 2 }, 'Tastings', 'Opening', '<p>Open on Friday</p>')
  await add(db, 'contents', { section_id: visit.section, title: 'Prices', html: '<p>A tasting costs ten euros</p>', type: 'content', position: 2 })
  await add(db, 'contents', { section_id: visit.section, title: 'Hidden', html: '<p>Tasting for staff</p>', type: 'content', position: -1 })
  const notes = await page({ slug: 'notes', title: 'Notes', position: 1, scope: 'private', space_id: space }, 'Cellar', 'Reserved', '<p>Tasting notes</p>')
  await page({ slug: 'later', title: 'Later', position: 3 }, 'Draft', 'Unpublished', '<p>Tasting to come</p>')
  await publishPages(db, [calendar.id, visit.id, notes.id], 'test')
})
afterAll(async () => { await drop() })

describe('recherche plein texte', () => {
  it('trouve par le texte du contenu, le titre de la section ou celui de la page, sans doublon', async () => {
    expect(await titles('tasting')).toEqual(['Prices', 'Opening'])
    expect(await titles('harvest')).toEqual(['Almanac'])
    expect(await titles('harvest tasting')).toEqual(['Prices', 'Almanac', 'Opening'])
    expect(await titles('zebra')).toEqual([])
    expect(await titles('the and')).toEqual([])
  })
  it('reste dans la zone demandée', async () => {
    expect(await titles('tasting', { kind: 'space', spaceId: space })).toEqual(['Reserved'])
    expect((await titles('tasting', { kind: 'all' })).sort()).toEqual(['Hidden', 'Opening', 'Prices', 'Reserved', 'Unpublished'])
  })
  it('utilise l’index plein texte des contenus', async () => {
    const areas: [SearchArea, string][] = [[{ kind: 'public' }, 'live_contents_search_idx'], [{ kind: 'space', spaceId: space }, 'live_contents_search_idx'], [{ kind: 'all' }, 'contents_search_idx']]
    for (const [area, index] of areas) {
      let plan = ''
      const explain: Pick<Queryable, 'rows'> = { rows: async (sql: string, params?: unknown[]) => {
        plan = await db.tx(async (q) => {
          // The table is too small for PostgreSQL to choose an index on its own.
          await q.run('SET LOCAL enable_seqscan = off')
          return (await q.rows(`EXPLAIN ${sql}`, params)).map((r) => r['QUERY PLAN']).join('\n')
        })
        return []
      } }
      await search(explain as Queryable, 'tasting', area)
      expect(plan).toContain(`Bitmap Index Scan on ${index} `)
    }
  })
})
