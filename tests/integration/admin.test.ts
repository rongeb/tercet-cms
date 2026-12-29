import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { publishPages } from '../../src/domain/publishing.ts'
import { RESOURCES } from '../../src/domain/resources.ts'
import { add, addPage, start, type Client, type Ctx } from './helpers.ts'

let ctx: Ctx
let c: Client
beforeAll(async () => { ctx = await start(); c = await ctx.admin() })
afterAll(() => ctx.close())
const last = async (table: string) => (await ctx.db.one(`SELECT * FROM ${table} ORDER BY id DESC LIMIT 1`))!
const PAGE = { title: 'T', slug: '', template: 'default', position: 1, scope: 'public', space_id: '' }

it('sert toutes les listes et tous les formulaires', async () => {
  await addPage(ctx.db, { slug: 'fumee' })
  for (const r of RESOURCES) {
    expect([r.key, (await c.api('GET', `/${r.key}`)).statusCode]).toEqual([r.key, 200])
    expect([r.key, (await c.api('GET', `/${r.key}/new`)).statusCode]).toEqual([r.key, r.noCreate ? 404 : 200])
  }
  for (const type of ['gallery', 'blog', 'map', 'link']) expect((await c.api('GET', `/contents/new?type=${type}`)).json().type).toBe(type)
  for (const u of ['/dashboard', '/arrangement', '/publishing', '/search?q=texte', '/audit', '/cache', '/files', '/editor/templates', '/uploads', '/uploads?status=validated', '/seo', '/seo/settings']) expect([u, (await c.api('GET', u)).statusCode]).toEqual([u, 200])
  for (const u of ['/pages/abc', '/pages/999999', '/pages/99999999999', '/files/9/usage', '/seo/pages/9999', '/inconnu']) {
    const res = await c.api('GET', u)
    expect([u, res.statusCode, res.json()]).toEqual([u, 404, { error: { code: 'notFound' } }])
  }
})

describe('pages, sections et contenus', () => {
  it('crée, publie, dispose et supprime une page', async () => {
    const created = await c.api('POST', '/pages', { ...PAGE, title: 'Nos Vins', position: '2' })
    expect(created.statusCode).toBe(200)
    const { id } = created.json()
    expect(await last('pages')).toMatchObject({ id, slug: 'nos-vins' })
    expect((await ctx.visitor().get('/nos-vins')).statusCode).toBe(404)
    const publish = async () => expect((await c.api('PUT', `/publishing/${id}`, {})).json()).toEqual({ published: true, linked: [] })
    await publish()
    expect((await ctx.visitor().get('/nos-vins')).statusCode).toBe(200)

    const { id: section } = (await c.api('POST', '/sections', { title: 'S1', page_id: id, position: 1 })).json()
    const { id: content } = (await c.api('POST', '/contents', { type: 'content', title: 'C1', section_id: section, position: 1, html: '<p>Bonjour</p><script>alert(1)</script><img src=x onerror=alert(1)>' })).json()
    expect((await c.api('GET', `/contents/${content}`)).json().values.html).toBe('<p>Bonjour</p><img src="x" />')
    await publish()
    expect((await ctx.visitor().get('/nos-vins')).body).toContain('<p>Bonjour</p>')

    expect((await c.api('PUT', `/arrangement/${id}`, { sections: [{ id: section, position: 4 }], contents: [{ id: content, position: -1 }] })).statusCode).toBe(200)
    await publish()
    expect((await ctx.visitor().get('/nos-vins')).body).not.toContain('Bonjour')
    expect((await c.api('GET', `/arrangement?page=${id}`)).json()).toMatchObject({ page: { id }, sections: [{ id: section, position: 4, contents: [{ id: content, position: -1 }] }] })
    expect((await c.api('PUT', `/arrangement/${id}`, { sections: [{ id: section, position: '4; DROP' }] })).statusCode).toBe(400)

    expect((await c.api('DELETE', `/pages/${id}`)).statusCode).toBe(200)
    expect(await ctx.db.one('SELECT 1 FROM contents WHERE id = $1', [content])).toBeUndefined()
    expect((await c.api('DELETE', `/pages/${id}`)).statusCode).toBe(404)
  })
  it('une disposition ne modifie pas une autre page', async () => {
    const [a, b] = [await addPage(ctx.db, { slug: 'pa' }), await addPage(ctx.db, { slug: 'pb' })]
    await c.api('PUT', `/arrangement/${a.id}`, { sections: [{ id: b.section, position: 9 }], contents: [{ id: b.content, position: 9 }] })
    expect((await ctx.db.one('SELECT position FROM contents WHERE id = $1', [b.content]))!.position).toBe(1)
  })
  it('signale les erreurs par champ, sous forme de codes', async () => {
    const errors = async (over: object) => { const r = await c.api('POST', '/pages', { ...PAGE, ...over }); return [r.statusCode, r.json().errors] }
    // Addresses taken by the application itself.
    for (const slug of ['admin', 'portal', 'search', 'comment']) expect([slug, ...await errors({ slug })]).toEqual([slug, 422, { slug: { code: 'slugReserved' } }])
    expect(await errors({ template: '../error' })).toEqual([422, { template: { code: 'template' } }])
    expect(await errors({ slug: 'pa' })).toEqual([422, { slug: { code: 'slugTaken' } }])
    expect(await errors({ title: '', position: 'x' })).toEqual([422, { title: { code: 'required' }, position: { code: 'integer' } }])
    expect(await errors({ scope: 'private' })).toEqual([422, { space_id: { code: 'spaceRequired' } }])
  })
  it('ignore les champs non prévus', async () => {
    const { id } = await addPage(ctx.db, { slug: 'brouillon', published: false })
    await c.api('PUT', `/pages/${id}`, { ...PAGE, slug: 'brouillon', published: true, id: 1 })
    expect(await ctx.db.one('SELECT 1 FROM live_pages WHERE id = $1', [id])).toBeUndefined()
  })
  it('enregistre une carte et refuse des coordonnées invalides', async () => {
    const { id, section } = await addPage(ctx.db, { slug: 'carte' })
    const base = { type: 'map', title: 'Carte', section_id: section, position: 2, html: '' }
    expect((await c.api('POST', '/contents', { ...base, gps: '200 ; 3 ; x' })).json().errors).toEqual({ gps: { code: 'gps' } })
    await c.api('POST', '/contents', { ...base, gps: '48,85 ; 2.29 ; <b>Tour</b>\n45 ; 4' })
    expect((await last('contents')).gps).toEqual([{ latitude: 48.85, longitude: 2.29, description: '<b>Tour</b>' }, { latitude: 45, longitude: 4, description: '' }])
    await publishPages(ctx.db, [id], '')
    expect((await ctx.visitor().get('/carte')).body).not.toContain('<b>Tour</b>')
  })
  it('gère articles, galeries et liens', async () => {
    const { id, section, content } = await addPage(ctx.db, { slug: 'types' })
    await c.api('POST', '/contents', { type: 'blog', title: 'Article', section_id: section, position: 2, html: '<p>A</p>', author: 'Zoé', themes: 'vin', image: '/filesbank/a.jpg' })
    await c.api('POST', '/contents', { type: 'link', title: 'Lien', section_id: section, source_id: content, position: 3, html: '<p>L</p>' })
    await publishPages(ctx.db, [id], '')
    const { body } = await ctx.visitor().get('/types')
    expect(body).toContain('By Zoé')
    expect(body).toContain('<p>L</p>')
    expect((await c.api('POST', '/contents', { type: 'gallery', title: 'G', section_id: section, position: 1, html: '', image: 'javascript:alert(1)' })).json().errors).toEqual({ image: { code: 'urlOrPath' } })
  })
  it('recherche dans les contenus', async () => {
    await addPage(ctx.db, { slug: 'chai', published: false }, '<p>Les barriques du chai</p>')
    expect((await c.api('GET', '/search?q=barrique')).json().results).toMatchObject([{ visible: false, extract: expect.stringContaining('barriques') }])
    expect((await c.api('GET', `/search?q=${encodeURIComponent("'); DROP TABLE pages; -- & | ! <x>")}`)).statusCode).toBe(200)
  })
})

describe('utilisateurs', () => {
  it('crée un compte dont le mot de passe provisoire doit être changé', async () => {
    const marie = { username: 'marie', role: 'user', password: 'provisoire tres long' }
    expect((await c.api('POST', '/users', { ...marie, password: 'court' })).json().errors).toEqual({ password: { code: 'password.short', params: { min: 12 } } })
    expect((await c.api('POST', '/users', marie)).statusCode).toBe(200)
    expect(await last('users')).toMatchObject({ must_change_password: true, role: 'user' })
    expect((await c.api('POST', '/users', { ...marie, username: 'MARIE' })).json().errors).toEqual({ username: { code: 'usernameTaken' } })
    expect((await c.api('GET', `/users/${(await last('users')).id}`)).json().values).toEqual({ username: 'marie', role: 'user', password: '' })
  })
  it('n’envoie aucune empreinte de mot de passe', async () => {
    for (const u of ['/users', '/members', '/session', '/audit']) expect((await c.api('GET', u)).body).not.toMatch(/argon2|password_hash/)
  })
  it('journalise les actions', async () => expect((await c.api('GET', '/audit')).json().rows).toContainEqual(expect.objectContaining({ action: 'created', target: expect.stringContaining('users'), username: 'chef' })))
})

describe('fichiers', () => {
  const image = () => sharp({ create: { width: 30, height: 20, channels: 3, background: '#00f' } }).jpeg().toBuffer()
  it('ajoute, affiche et supprime une image', async () => {
    expect((await c.upload('/admin/api/files', 'Photo été.jpg', await image(), { label: 'Été' })).statusCode).toBe(200)
    const f = await last('files')
    const res = await ctx.visitor().get(`/filesbank/${f.name}`)
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-security-policy']).toContain('sandbox')
    expect((await c.api('GET', '/files')).json().files).toMatchObject([{ label: 'Été', url: `/filesbank/${f.name}`, image: true }])
    await c.api('PUT', `/files/${f.id}`, { label: 'Hiver', meta: 'm' })
    expect((await last('files')).label).toBe('Hiver')
    const { content } = await addPage(ctx.db, { slug: 'image' }, `<img src="/filesbank/${f.name}">`)
    expect((await c.api('GET', `/files/${f.id}/usage`)).json().contents).toMatchObject([{ id: content }])
    expect((await c.api('DELETE', `/files/${f.id}`)).statusCode).toBe(200)
    expect((await ctx.visitor().get(`/filesbank/${f.name}`)).statusCode).toBe(404)
  })
  it('accepte un SVG, servi sans pouvoir exécuter de script', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><script>alert(1)</script><rect width="9" height="9"/></svg>'
    expect((await c.upload('/admin/api/files', 'logo.svg', Buffer.from(svg))).statusCode).toBe(200)
    const res = await ctx.visitor().get(`/filesbank/${(await last('files')).name}`)
    expect(res.headers['content-type']).toContain('image/svg+xml')
    expect(res.headers['content-security-policy']).toMatch(/default-src 'none'.*sandbox|sandbox.*default-src 'none'/)
    expect(res.body).not.toContain('script')
  })
  it('refuse un fichier dangereux', async () => {
    const send = async (n: string, b: string) => (await c.upload('/admin/api/files', n, Buffer.from(b))).json().errors.file.code
    expect([await send('a.php', '<?php'), await send('a.svg', '<html/>'), await send('a.jpg', '<?php')]).toEqual(['upload.type', 'upload.svg', 'upload.mismatch'])
    expect((await c.upload('/admin/api/files', 'gros.txt', Buffer.alloc(11 * 1024 * 1024, 'a'))).statusCode).toBeGreaterThanOrEqual(413)
  })
})

describe('messages', () => {
  it('sont transmis en JSON et ne se modifient pas', async () => {
    const id = await add(ctx.db, 'messages', { name: '<script>alert(1)</script>', body: '</textarea><script>alert(2)</script>' })
    const res = await c.api('GET', `/messages/${id}`)
    expect(res.headers['content-type']).toContain('application/json')
    expect(res.json()).toMatchObject({ readonly: true, values: { name: '<script>alert(1)</script>' } })
    expect((await c.api('PUT', `/messages/${id}`, { body: 'x' })).statusCode).toBe(404)
    expect((await c.api('DELETE', `/messages/${id}`)).statusCode).toBe(200)
  })
})

it('sert l’interface à toutes les adresses du back-office, sans données', async () => {
  for (const u of ['/admin', '/admin/', '/admin/login', '/admin/pages/12']) {
    const res = await ctx.visitor().get(u)
    expect([u, res.statusCode]).toEqual([u, 200])
    expect(res.headers['content-security-policy']).toContain("script-src 'self';")
    expect(res.headers['cache-control']).toBe('no-cache')
    expect(res.headers['set-cookie']).toBeUndefined()
    expect(res.body).toContain('id="app"')
  }
})
