import { randomBytes } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, inject, it } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { DATABASE_DIR, createDatabase, initDatabase, requireDatabase } from '../../src/database.ts'
import { connect, type Db } from '../../src/db.ts'
import { hashPassword } from '../../src/security/password.ts'
import { Client, PASSWORD } from './helpers.ts'
import { cleanHtml } from '../../src/security/html.ts'

// A name to escape: it comes from DATABASE_URL, not from the code.
const name = `tercet-l'essai_${randomBytes(4).toString('hex')}`
const url = new URL(inject('postgres'))
url.pathname = `/${encodeURIComponent(name)}`
let db: Db
beforeAll(async () => {
  expect(await createDatabase(url.href)).toBe(true)
  db = connect(url.href)
})
afterAll(async () => {
  await db.close()
  const root = connect(inject('postgres'))
  await root.run(`DROP DATABASE "${name}" WITH (FORCE)`)
  await root.close()
})

it('refuse de démarrer sur une base vide', () => expect(requireDatabase(db)).rejects.toThrow(/db:init/))

it('crée les tables et les données une seule fois', async () => {
  expect(await initDatabase(db)).toBe(true)
  await requireDatabase(db)
  await db.run("UPDATE pages SET title = 'Modifiée' WHERE id = 1")
  expect(await createDatabase(url.href)).toBe(false)
  expect(await initDatabase(db)).toBe(false)
  expect(await db.rows('SELECT title FROM pages WHERE id = 1')).toEqual([{ title: 'Modifiée' }])
  expect(await db.one(`SELECT (SELECT count(*)::int FROM sections) AS sections, (SELECT count(*)::int FROM contents) AS contents,
    (SELECT count(*)::int FROM html_templates) AS templates, (SELECT count(*)::int FROM users) AS users,
    (SELECT count(*)::int FROM members) AS members`)).toEqual({ sections: 10, contents: 18, templates: 2, users: 0, members: 0 })
})

it('laisse les compteurs après les données fournies', async () => {
  const { id } = (await db.one("INSERT INTO sections (page_id, title) VALUES (1, 'n') RETURNING id"))!
  expect(id).toBe(12)
  await db.run('DELETE FROM sections WHERE id = $1', [id])
})

it('indexe chaque clé étrangère', async () => {
  expect(await db.rows(`SELECT conrelid::regclass::text AS "table", conname FROM pg_constraint c WHERE contype = 'f'
    AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indpred IS NULL AND i.indkey[0] = c.conkey[1])`)).toEqual([])
})

it('ne fournit que du HTML déjà propre et des images présentes', async () => {
  const rows = await db.rows('SELECT html FROM contents UNION ALL SELECT html FROM html_templates')
  for (const { html } of rows) expect(cleanHtml(html)).toBe(html)
  const files = await db.rows('SELECT name, thumbnail, size::int FROM files')
  const images = await db.rows("SELECT image FROM contents WHERE image <> ''")
  const cited = [...rows.map((r) => r.html), ...images.map((r) => `${r.image}"`)].flatMap((text) => [...text.matchAll(/\/filesbank\/([^"]+)/g)].map((m) => m[1]))
  expect(cited).toContain('demo-carrousel-1.jpg')
  expect(files.map((f) => f.name)).toEqual(expect.arrayContaining(cited))
  for (const f of files) {
    expect((await stat(join(DATABASE_DIR, 'filesbank', f.name))).size).toBe(f.size)
    await stat(join(DATABASE_DIR, 'filesbank', f.thumbnail))
  }
})

it('affiche le site fourni', async () => {
  const app = await buildApp({ config: loadConfig({ NODE_ENV: 'test', PUBLIC_URL: 'http://localhost:3000', DATABASE_URL: url.href, SESSION_SECRET: 't'.repeat(40) }), logger: false })
  try {
    const res = await app.inject('/')
    expect(res.statusCode).toBe(200)
    expect(res.body).toContain('Bienvenue sur votre site')
    expect(res.body).toContain('Catégorie A')
    expect(res.body).toContain('href="/actualites"')
    // Every file the home page asks for exists, and none comes from another site.
    const used = [...res.body.matchAll(/<(?:script|link rel="(?:stylesheet|icon)"|img)[^>]*? (?:src|href)="([^"]+)"/g)].map((m) => m[1]!).filter((u) => !u.startsWith('data:') && !u.startsWith('/filesbank/'))
    expect(used.length).toBeGreaterThan(6)
    for (const u of used) expect([u, u.startsWith('/') ? (await app.inject(u)).statusCode : 'externe']).toEqual([u, 200])
    const news = await app.inject('/actualites')
    expect(news.statusCode).toBe(200)
    expect(news.body.match(/ Exemple<\/strong>/g)).toHaveLength(2)
    expect(news.body).not.toContain('Alex Exemple')
    // The welcome page cannot be read without a validated account, and the space's token is not public.
    const space = (await db.one('SELECT token FROM spaces'))!
    expect(space.token).toMatch(/^[0-9a-f]{64}$/)
    expect((await app.inject('/bienvenue')).statusCode).toBe(404)
    expect((await app.inject('/espace/page/bienvenue')).body).not.toContain('Bienvenue dans votre espace')
    for (const { body } of [res, news, await app.inject('/sitemap.xml'), await app.inject('/llms.txt'), await app.inject('/api/pages')]) expect(body).not.toMatch(new RegExp(`${space.token}|bienvenue"|/bienvenue`))
    // With a validated account, it is the first page displayed.
    await db.run("INSERT INTO members (space_id, email, password_hash, validated) VALUES (1, 'client@example.com', $1, true)", [await hashPassword(PASSWORD)])
    const member = new Client(app)
    expect((await member.loginMember(space.token, 'client@example.com')).statusCode).toBe(303)
    expect((await member.get('/espace/accueil')).body).toContain('Bienvenue dans votre espace privé')
  } finally { await app.close() }
})
