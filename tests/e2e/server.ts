// Full application on a disposable PostgreSQL database, filled with test data.
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { createDatabase, initDatabase } from '../../src/database.ts'
import { connect, type Row } from '../../src/db.ts'
import { publishPages } from '../../src/domain/publishing.ts'
import { hashPassword } from '../../src/security/password.ts'
import { startPostgres } from '../integration/postgres.ts'
import { PASSWORD } from './fixtures.ts'
import { CLIENTS, fakeProviders } from '../integration/oidc.ts'
import type { SeoAssistant } from '../../src/ai/assistant.ts'

const { url } = await startPostgres()
const db = connect(url)
await initDatabase(db, { data: false })
const add = async (table: string, row: Row): Promise<number> => {
  const k = Object.keys(row)
  return (await db.one(`INSERT INTO ${table} (${k.join(', ')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, Object.values(row)))!.id
}
const password_hash = await hashPassword(PASSWORD)
for (const username of ['chef', 'chef2', 'provisoire']) await add('users', { username, password_hash, role: 'admin', must_change_password: username === 'provisoire' })
for (const username of ['redac', 'francais']) await add('users', { username, password_hash, role: 'user' })
const space = await add('spaces', { name: 'Alpha', token: 'jeton-alpha' })
await add('members', { space_id: space, email: 'ana@site.test', password_hash, validated: true })
await add('html_templates', { label: 'Encadré', html: '<div class="alert alert-info">Encadré prêt</div>' })

const page = async ({ published = true, ...row }: Row, sections: Record<number, Row[]>) => {
  const page_id = await add('pages', { position: 1, ...row })
  for (const [position, contents] of Object.entries(sections)) {
    const section_id = await add('sections', { page_id, title: `Section ${position}`, position: Number(position) })
    for (const [i, c] of contents.entries()) await add('contents', { section_id, title: `Contenu ${position}.${i + 1}`, position: i + 1, ...c })
  }
  if (published) await publishPages(db, [page_id], 'chef')
}
const image = (n: number) => `/assets/${['pdf', 'word'][n]}.png`
await page({ title: 'Accueil', slug: 'index', template: 'index', contact_form: true }, {
  1: [{ html: '<p class="m-0">Fermé lundi</p>' }],
  2: [{ html: '<ul><li><a href="#presentation">À propos</a></li><li><a href="#contact">Contact</a></li></ul>' }],
  3: [{ html: '<h1>Bienvenue</h1>', image: image(0) }, { html: '<h2>Deuxième vue</h2>', image: image(1) }],
  4: [{ html: '<p>Une présentation du domaine assez longue pour décrire la page.</p>' }],
  5: [{ html: '<h2>Photos</h2>' }, { type: 'gallery', title: 'Photo A', subtitle: 'Vignes', image: image(0) }, { type: 'gallery', title: 'Photo B', subtitle: 'Cave', image: image(1) }],
  7: [{ html: '<p>Nous joindre</p>' }],
  8: [{ html: '', type: 'map', gps: JSON.stringify([{ latitude: 48.85, longitude: 2.29, description: '<img src=x onerror=alert(1)>' }]) }],
  9: [{ html: '<p>Éditeur du site</p>' }],
})
await page({ title: 'Blog', slug: 'blog', template: 'blog', position: 2, comment_form: true }, { 1: [{ type: 'blog', html: '<p>Premier article</p>', author: 'Zoé' }] })
await page({ title: 'Icônes', slug: 'icones', position: 3 }, { 1: [{ html: '<div class="icone"><i class="fa fa-star"></i><span class="vide"></span><a class="scroll" href="#x"><i class="ion-home"></i></a></div>' }] })
await page({ title: 'À optimiser', slug: 'optimiser', position: 4 }, { 1: [{ html: '<p>Texte</p>' }] })
await page({ title: 'Documents', slug: 'documents', scope: 'private', space_id: space, upload_form: true }, { 1: [{ html: '<p>Bienvenue dans votre espace</p>' }] })

await page({ title: 'Page assistée', slug: 'assistee', position: 5 }, { 1: [{ html: '<p>Visite de la cave</p>' }] })
// Contents provided with the project (database/04_site_data.sql): the editor must not damage them.
const samplesUrl = url.replace(/[^/]+$/, 'tercet_fournis')
await createDatabase(samplesUrl)
const provided = connect(samplesUrl)
await initDatabase(provided)
const samples = await provided.rows("SELECT html FROM contents WHERE html <> '' ORDER BY id")
await provided.close()
await page({ title: 'Atelier', slug: 'atelier', position: 7 }, { 1: [{ title: 'Texte atelier', html: '<p>Version initiale</p>' }] })
await page({ title: 'Annexe', slug: 'annexe', position: 8 }, { 1: [{ title: 'Texte annexe', html: '<p>Annexe</p>' }] })
await page({ title: 'Sources', slug: 'sources', position: 9 }, { 1: [{ type: 'blog', title: 'Article repris', html: '<p>Le texte original</p>' }, { type: 'blog', title: 'Second article', html: '<p>Autre texte</p>' }] })
await page({ title: 'Reprise', slug: 'reprise', position: 10 }, { 1: [{ html: '<p>Début</p>' }] })
await page({ title: 'Contenus fournis', slug: 'fournis', position: 6, published: false }, { 1: samples })
await db.run('UPDATE seo_settings SET ai_enabled = true')

// Replaces the call to the provider: no test leaves the machine.
const assistant: SeoAssistant = { suggest: async () => ({ title: 'Visite de la cave du domaine à Fleurie', description: '', summary: 'La cave se visite toute l’année.', faq: [{ question: 'Faut-il réserver ?', answer: 'Non.' }], og_title: '', og_description: '', advice: ['Add the price of the tour.'] }) }

const config = loadConfig({ ...CLIENTS, NODE_ENV: 'test', PUBLIC_URL: 'http://localhost:3100', PAGE_CACHE: 'on', DATABASE_URL: url, SESSION_SECRET: 'e'.repeat(40), STORAGE_DIR: await mkdtemp(join(tmpdir(), 'tercet-e2e-')) })
const app = await buildApp({ config, assistant, issuers: (await fakeProviders()).issuers, logger: false, limits: { requests: 10_000, login: 100, formMinAgeMs: 0 } })
await db.close()
await app.listen({ host: 'localhost', port: 3100 })
