import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hashPassword } from '../../src/security/password.ts'
import { PASSWORD, add, addPage, start, type Ctx } from './helpers.ts'

let ctx: Ctx
let a = 0
let b = 0
beforeAll(async () => {
  ctx = await start()
  a = await add(ctx.db, 'spaces', { name: 'Alpha', token: 'jeton-alpha' })
  b = await add(ctx.db, 'spaces', { name: 'Bêta', token: 'jeton-beta' })
  const password_hash = await hashPassword(PASSWORD)
  await add(ctx.db, 'members', { space_id: a, email: 'ana@site.test', password_hash, validated: true, first_name: 'Ana' })
  await add(ctx.db, 'members', { space_id: a, email: 'autre@site.test', password_hash, validated: true })
  await add(ctx.db, 'members', { space_id: b, email: 'bob@site.test', password_hash, validated: true })
  await add(ctx.db, 'members', { space_id: a, email: 'attente@site.test', password_hash, validated: false })
  await addPage(ctx.db, { slug: 'docs', title: 'Documents', scope: 'private', space_id: a, upload_form: true }, '<p>Contrat Alpha</p>')
  await addPage(ctx.db, { slug: 'prix', title: 'Prix', scope: 'private', space_id: b }, '<p>Contrat Bêta</p>')
})
afterAll(() => ctx.close())
const ana = async () => { const c = ctx.visitor(); await c.loginMember('jeton-alpha', 'ana@site.test'); return c }

describe('accès', () => {
  it('ouvre seulement son espace', async () => {
    const c = await ana()
    expect((await c.get('/espace/accueil')).body).toContain('Contrat Alpha')
    expect((await c.get('/espace/page/prix')).statusCode).toBe(404)
    expect((await c.get('/api/space/pages/prix')).statusCode).toBe(404)
    expect((await c.get('/api/space/pages')).json().data).toHaveLength(1)
    const found = (await c.send({ method: 'POST', url: '/api/space/search', payload: { search: 'contrat' }, headers: { 'x-csrf-token': c.csrf } })).json()
    expect(found.results.map((r: { slug: string }) => r.slug)).toEqual(['docs'])
  })
  it('refuse un compte non validé, un mauvais espace et un visiteur', async () => {
    expect((await ctx.visitor().loginMember('jeton-alpha', 'attente@site.test')).body).toContain('pas encore validé')
    expect((await ctx.visitor().get('/espace/inscription?myspace=jeton-alpha')).body).toContain('Prénom')
    expect((await ctx.visitor().loginMember('jeton-beta', 'ana@site.test')).statusCode).toBe(401)
    expect((await ctx.visitor().loginMember('faux', 'ana@site.test')).statusCode).toBe(403)
    for (const u of ['/espace/accueil', '/espace/page/docs', '/espace/mes-informations', '/espace/fichiers/1']) expect((await ctx.visitor().get(u)).headers.location).toBe('/espace')
  })
  it("ne donne aucun accès au back-office, et inversement", async () => {
    expect((await (await ana()).api('GET', '/dashboard')).statusCode).toBe(401)
    expect((await (await ctx.admin()).get('/espace/accueil')).headers.location).toBe('/espace')
  })
})

describe('compte', () => {
  it('enregistre une demande à valider, sans accepter validated ni space_id', async () => {
    const v = ctx.visitor()
    await v.get('/espace/inscription?myspace=jeton-alpha')
    const data = { myspace: 'jeton-alpha', email: 'neuf@site.test', password: PASSWORD, confirm: PASSWORD, first_name: 'Neuf', website: '', validated: '1', space_id: b }
    const first = await v.post('/espace/inscription', data)
    expect(first.statusCode).toBe(200)
    expect(await ctx.db.one("SELECT validated, space_id FROM members WHERE email = 'neuf@site.test'")).toEqual({ validated: false, space_id: a })
    const again = await v.post('/espace/inscription', data)
    expect(/<h1.*?<\/p>/s.exec(again.body)![0]).toBe(/<h1.*?<\/p>/s.exec(first.body)![0])
    expect((await ctx.visitor().get('/espace/inscription')).statusCode).toBe(404)
  })
  it('modifie ses informations et rien d’autre', async () => {
    const c = await ana()
    await c.post('/espace/mes-informations', { first_name: 'Anna', website: '', email: 'pirate@site.test', space_id: b })
    expect(await ctx.db.one("SELECT first_name, space_id FROM members WHERE email = 'ana@site.test'")).toEqual({ first_name: 'Anna', space_id: a })
    expect((await c.post('/espace/mes-informations', { website: 'javascript:alert(1)' })).statusCode).toBe(422)
    expect((await c.post('/espace/mes-informations', { website: '', current: 'faux', password: 'nouvelle phrase longue', confirm: 'nouvelle phrase longue' })).body).toContain('Le mot de passe actuel est incorrect')
  })
  it('réinitialise un mot de passe avec un lien à usage unique', async () => {
    const connected = ctx.visitor()
    await connected.loginMember('jeton-beta', 'bob@site.test')
    const v = ctx.visitor()
    await v.get('/espace/mot-de-passe-oublie?myspace=jeton-beta')
    const known = await v.send({ method: 'POST', url: '/espace/mot-de-passe-oublie', payload: `_csrf=${v.csrf}&myspace=jeton-beta&email=bob%40site.test`, headers: { 'content-type': 'application/x-www-form-urlencoded', host: 'evil.test' } })
    const unknown = await v.post('/espace/mot-de-passe-oublie', { myspace: 'jeton-beta', email: 'personne@site.test' })
    expect(/<h1.*?<\/p>/s.exec(unknown.body)![0]).toBe(/<h1.*?<\/p>/s.exec(known.body)![0])
    await expect.poll(() => ctx.mails.length).toBe(1)
    expect(ctx.mails[0]!.to).toBe('bob@site.test')
    const link = /http\S+/.exec(ctx.mails[0]!.text)![0]
    expect(link).toMatch(/^http:\/\/localhost:3000\/espace\/nouveau-mot-de-passe\?token=/)
    const token = new URL(link).searchParams.get('token')!
    expect(JSON.stringify(await ctx.db.rows("SELECT encode(token_hash, 'escape') FROM password_resets UNION ALL SELECT body FROM messages"))).not.toContain(token)
    const next = 'une autre phrase longue'
    await v.get(`/espace/nouveau-mot-de-passe?token=${token}`)
    expect((await v.post('/espace/nouveau-mot-de-passe', { token, password: next, confirm: next })).statusCode).toBe(200)
    expect((await v.post('/espace/nouveau-mot-de-passe', { token, password: next, confirm: next })).statusCode).toBe(422)
    expect((await connected.get('/espace/accueil')).headers.location).toBe('/espace')
    expect((await ctx.visitor().loginMember('jeton-beta', 'bob@site.test', next)).statusCode).toBe(303)
  })
  it('refuse un lien expiré', async () => {
    const { sha256 } = await import('../../src/security/tokens.ts')
    const { id } = (await ctx.db.one("SELECT id FROM members WHERE email = 'ana@site.test'"))!
    await ctx.db.run("INSERT INTO password_resets VALUES ($1, $2, now() - interval '1 minute')", [sha256('vieux'), id])
    const v = ctx.visitor()
    await v.get('/espace/nouveau-mot-de-passe?token=vieux')
    expect((await v.post('/espace/nouveau-mot-de-passe', { token: 'vieux', password: 'une autre phrase longue', confirm: 'une autre phrase longue' })).statusCode).toBe(422)
  })
})

describe('fichiers des clients', () => {
  it('envoi, isolement, validation, rotation et suppression', async () => {
    const c = await ana()
    const image = await sharp({ create: { width: 30, height: 20, channels: 3, background: '#0f0' } }).png().toBuffer()
    expect((await c.upload('/espace/page/docs/fichiers', 'Relevé (2026).png', image, { comment: 'Voici', status: 'validated' })).statusCode).toBe(303)
    const f = (await ctx.db.one('SELECT * FROM member_files'))!
    expect(f).toMatchObject({ status: 'waiting', space_id: a, email: 'ana@site.test', original_name: 'Relevé (2026).png' })

    const mine = await c.get(`/espace/fichiers/${f.id}`)
    expect(mine.statusCode).toBe(200)
    expect(mine.headers['content-disposition']).toMatch(/^attachment; filename="Relev_ _2026_\.png"/)
    expect(mine.headers['cache-control']).toBe('private, no-store')
    const other = ctx.visitor()
    await other.loginMember('jeton-alpha', 'autre@site.test')
    expect((await other.get(`/espace/fichiers/${f.id}`)).statusCode).toBe(404)
    expect((await ctx.visitor().get(`/filesbank/${f.name}`)).statusCode).toBe(404)

    const admin = await ctx.admin()
    expect((await c.api('POST', `/uploads/${f.id}/validate`)).statusCode).toBe(401)
    expect((await admin.api('GET', '/uploads')).json().files[0]).toMatchObject({ comment: 'Voici', space: 'Alpha', rotatable: true })
    for (const [m, u, d] of [['POST', 'image', { action: 'left' }], ['POST', 'image', { action: 'restore' }], ['PUT', 'comment', { comment: 'Lu' }], ['POST', 'validate', undefined]] as const) expect([u, (await admin.api(m, `/uploads/${f.id}/${u}`, d)).statusCode]).toEqual([u, 200])
    expect((await admin.get(`/admin/api/uploads/${f.id}/thumbnail`)).statusCode).toBe(200)
    expect((await admin.get(`/admin/api/uploads/${f.id}/download`)).statusCode).toBe(200)
    expect(await ctx.db.one('SELECT status, comment FROM member_files')).toEqual({ status: 'validated', comment: 'Lu' })
    await admin.api('DELETE', `/uploads/${f.id}`)
    expect((await c.get(`/espace/fichiers/${f.id}`)).statusCode).toBe(404)
  })
  it('refuse un type interdit et une page sans envoi', async () => {
    const c = await ana()
    const refused = await c.upload('/espace/page/docs/fichiers', 'x.php', Buffer.from('<?php'))
    expect(refused.statusCode).toBe(422)
    expect(refused.body).toContain('Type de fichier refusé')
    expect((await c.upload('/espace/page/prix/fichiers', 'x.txt', Buffer.from('ok'))).statusCode).toBe(404)
    expect((await ctx.visitor().upload('/espace/page/docs/fichiers', 'x.txt', Buffer.from('ok'))).statusCode).toBe(401)
  })
})
