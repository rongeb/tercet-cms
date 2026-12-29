import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { addPage, start, type Client, type Ctx } from './helpers.ts'

let ctx: Ctx
let c: Client
let page: { id: number; section: number; content: number }
let content: Record<string, unknown>
beforeAll(async () => {
  ctx = await start({}, { env: { PAGE_CACHE: 'on' } })
  c = await ctx.user()
  page = await addPage(ctx.db, { slug: 'enligne', title: 'En ligne' }, '<p>Texte publié</p>')
  content = { type: 'content', section_id: page.section, title: 'Contenu', position: 1, html: '<p>Texte en préparation</p>' }
})
beforeEach(async () => { await c.api('GET', '/session') })
afterAll(() => ctx.close())

const snapshot = () => ctx.db.rows(`SELECT 'p' AS kind, id, title, slug, updated_at, '' AS html FROM pages UNION ALL SELECT 's', id, title, '', NULL, '' FROM sections
  UNION ALL SELECT 'c', id, title, '', updated_at, html FROM contents ORDER BY 1, 2`)
const open = (path: string, values: Record<string, unknown>, options = {}) => c.post(`/admin/preview${path}`, values, options)

describe('aperçu avant enregistrement', () => {
  it('montre le contenu modifié d’une page en ligne sans rien changer', async () => {
    const before = await snapshot()
    const audit = (await ctx.db.one('SELECT count(*)::int AS n FROM audit_log'))!.n
    expect((await c.api('POST', `/contents/${page.content}/preview`, content)).json()).toEqual({ ok: true })
    const res = await open(`/contents/${page.content}`, content)
    expect(res.statusCode).toBe(200)
    expect(res.body).toContain('Texte en préparation')
    expect(res.body).not.toContain('Texte publié')
    expect(res.body).toContain('noindex, nofollow')
    expect(res.body).toContain('Preview')
    expect(res.headers['cache-control']).toBe('no-store')
    expect(await snapshot()).toEqual(before)
    expect((await ctx.db.one('SELECT count(*)::int AS n FROM audit_log'))!.n).toBe(audit)
    const seen = (await ctx.visitor().get('/enligne')).body
    expect(seen).toContain('Texte publié')
    expect(seen).not.toContain('en préparation')
    expect(seen).not.toContain('Preview')
  })
  it('montre un contenu et une page pas encore créés', async () => {
    const before = await snapshot()
    const { body } = await open('/contents', { ...content, html: '<p>Tout nouveau</p>' })
    expect(body).toContain('Tout nouveau')
    expect(body).toContain('Texte publié')
    const created = await open('/pages', { title: 'Page inédite', slug: '', template: 'default', position: 1, scope: 'public', space_id: '', contact_form: '1' })
    expect(created.body).toContain('Page inédite')
    expect(await snapshot()).toEqual(before)
  })
  it('montre les réglages modifiés d’une page', async () => {
    const { body } = await open(`/pages/${page.id}`, { title: 'Nouveau titre', slug: 'enligne', template: 'default', position: 1, scope: 'public', space_id: '' })
    expect(body).toContain('<h1>Nouveau titre</h1>')
    expect(body).toContain('Texte publié')
    expect((await ctx.db.one('SELECT title FROM pages WHERE id = $1', [page.id]))!.title).toBe('En ligne')
  })
  it('nettoie le HTML comme à l’enregistrement', async () => {
    const { body } = await open(`/contents/${page.content}`, { ...content, html: '<p onclick="x()">Sûr</p><script>alert(1)</script>' })
    expect(body).toContain('<p>Sûr</p>')
    expect(body).not.toContain('alert(1)')
  })
  it('accepte un contenu de la taille maximale', async () => {
    const res = await open(`/contents/${page.content}`, { ...content, html: `<p>${'é<br />'.repeat(70_000)}</p>` })
    expect(res.statusCode).toBe(200)
  })
  it('signale les erreurs champ par champ', async () => {
    expect((await c.api('POST', '/pages/preview', { title: '', template: 'default', position: 1, scope: 'public' })).json().errors).toHaveProperty('title')
    const taken = { title: 'x', slug: 'enligne', template: 'default', position: 1, scope: 'public' }
    expect((await c.api('POST', '/pages/preview', taken)).json().errors).toEqual({ slug: { code: 'slugTaken' } })
    expect((await open('/pages', taken)).statusCode).toBe(422)
    expect((await c.api('POST', '/contents/999999/preview', content)).statusCode).toBe(422)
  })
  it('est réservé aux personnes connectées, avec jeton, et aux pages et contenus', async () => {
    expect((await ctx.visitor().post('/admin/preview/contents', content)).headers.location).toBe('/admin/login')
    expect((await open('/contents', content, { csrf: null })).statusCode).toBe(403)
    expect((await open('/contents', content, { headers: { origin: 'https://ailleurs.test' } })).statusCode).toBe(403)
    expect((await open('/users', { username: 'pirate', role: 'admin', password: 'x' })).statusCode).toBe(404)
    expect((await c.api('POST', '/users/preview', {})).statusCode).toBe(404)
  })
  it('garde le cache des visiteurs', async () => {
    await vi.waitUntil(() => ctx.app.pageCache.connected)
    await ctx.visitor().get('/enligne')
    await expect.poll(() => ctx.app.pageCache.size).toBe(1)
    const size = ctx.app.pageCache.size
    await c.api('POST', `/contents/${page.content}/preview`, content)
    await open(`/contents/${page.content}`, content)
    expect(ctx.app.pageCache.size).toBe(size)
  })
})
