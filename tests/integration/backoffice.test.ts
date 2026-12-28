import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { publishPages } from '../../src/domain/publishing.ts'
import { PASSWORD, add, addPage, start, type Client, type Ctx } from './helpers.ts'

let ctx: Ctx
let admin: Client
let user: Client
beforeAll(async () => { ctx = await start(); admin = await ctx.admin(); user = await ctx.user() })
afterAll(() => ctx.close())
const png = () => sharp({ create: { width: 30, height: 20, channels: 3, background: '#0f0' } }).png().toBuffer()

describe('commentaires', () => {
  const comment = { name: 'Léa', company: '', email: '', body: 'Très bien', status: 'visible' }
  it('rejoignent la page de leur article', async () => {
    const [a, b] = [await addPage(ctx.db, { slug: 'art-a', comment_form: true }, '', 'blog'), await addPage(ctx.db, { slug: 'art-b', comment_form: true }, '', 'blog')]
    const { id } = (await user.api('POST', '/comments', { ...comment, content_id: a.content, page_id: b.id })).json()
    const page = async () => (await ctx.db.one('SELECT page_id FROM comments WHERE id = $1', [id]))!.page_id
    // The page is deduced from the article, never read from the request.
    expect(await page()).toBe(a.id)
    await user.api('PUT', `/comments/${id}`, { ...comment, content_id: b.content })
    expect(await page()).toBe(b.id)
    expect((await ctx.visitor().get('/art-b')).body).toContain('Très bien')
    await user.api('PUT', `/comments/${id}`, { ...comment, content_id: b.content, status: 'hidden' })
    expect((await ctx.visitor().get('/art-b')).body).not.toContain('Très bien')
  })
  it('restent modifiables quand l’article n’existe plus, mais ne peuvent pas en rejoindre un absent', async () => {
    const { id: page_id, content } = await addPage(ctx.db, { slug: 'art-c', comment_form: true, published: false }, '', 'blog')
    const id = await add(ctx.db, 'comments', { page_id, content_id: content, name: 'Léa', body: 'a' })
    await ctx.db.run('DELETE FROM contents WHERE id = $1', [content])
    expect((await user.api('PUT', `/comments/${id}`, { ...comment, content_id: content, body: 'corrigé' })).statusCode).toBe(200)
    const wrong = await user.api('PUT', `/comments/${id}`, { ...comment, content_id: 999_999 })
    expect([wrong.statusCode, wrong.json()]).toEqual([422, { errors: { content_id: { code: 'choice' } } }])
    expect((await user.api('POST', '/comments', { ...comment, content_id: content })).statusCode).toBe(422)
  })
})

describe('espaces privés', () => {
  it('reçoivent un jeton imprévisible, que la requête ne choisit pas et qu’un changement de nom conserve', async () => {
    const { id } = (await user.api('POST', '/spaces', { name: 'Alpha', token: 'facile' })).json()
    const token = async () => (await ctx.db.one('SELECT token FROM spaces WHERE id = $1', [id]))!.token as string
    const first = await token()
    expect(first).toMatch(/^[\w-]{20,}$/)
    await user.api('PUT', `/spaces/${id}`, { name: 'Bêta', token: 'facile' })
    expect(await token()).toBe(first)
    expect((await user.api('GET', '/spaces')).json().rows).toContainEqual(expect.objectContaining({ name: 'Bêta', members: 0, link: `/espace?myspace=${first}` }))
  })
  it('ne sont supprimés avec une page en ligne que par un administrateur', async () => {
    const id = await add(ctx.db, 'spaces', { name: 'Clients', token: 'jeton-clients' })
    const page = await addPage(ctx.db, { slug: 'reserve', scope: 'private', space_id: id })
    await add(ctx.db, 'members', { space_id: id, email: 'ana@site.test', password_hash: 'x' })
    const refused = await user.api('DELETE', `/spaces/${id}`)
    expect([refused.statusCode, refused.json()]).toEqual([409, { error: { code: 'deleteLive' } }])
    const left = async () => [(await ctx.db.rows('SELECT 1 FROM pages WHERE id = $1 UNION ALL SELECT 1 FROM live_pages WHERE id = $1', [page.id])).length, (await ctx.db.rows('SELECT 1 FROM members WHERE space_id = $1', [id])).length]
    expect(await left()).toEqual([2, 1])
    expect((await admin.api('DELETE', `/spaces/${id}`)).statusCode).toBe(200)
    expect(await left()).toEqual([0, 0])
  })
})

describe('clients', () => {
  it('ont une adresse unique dans leur espace seulement', async () => {
    const [a, b] = [await add(ctx.db, 'spaces', { name: 'A', token: 'jeton-a' }), await add(ctx.db, 'spaces', { name: 'B', token: 'jeton-b' })]
    const create = async (space_id: number, over = {}) => { const r = await user.api('POST', '/members', { space_id, email: 'bob@site.test', password: PASSWORD, validated: true, website: '', ...over }); return [r.statusCode, r.json().errors] }
    expect(await create(a)).toEqual([200, undefined])
    expect(await create(a, { email: 'BOB@site.test' })).toEqual([422, { email: { code: 'emailTaken' } }])
    expect(await create(b)).toEqual([200, undefined])
    expect((await create(a, { email: 'sans@site.test', password: '' }))[1]).toHaveProperty('password')
    expect((await create(999_999, { email: 'x@site.test' }))[0]).toBe(422)
  })
})

describe('comptes', () => {
  it('perdent leurs sessions quand un administrateur choisit leur mot de passe, qui devient provisoire', async () => {
    const { id } = (await ctx.db.one("SELECT id FROM users WHERE username = 'redac'"))!
    const session = await ctx.user()
    const next = 'phrase provisoire donnée'
    const save = (password: string) => admin.api('PUT', `/users/${id}`, { username: 'redac', role: 'user', password })
    await save('')
    expect((await session.api('GET', '/dashboard')).statusCode).toBe(200)
    await save(next)
    expect((await session.api('GET', '/dashboard')).statusCode).toBe(401)
    expect((await ctx.visitor().login('redac', next)).json().user.mustChangePassword).toBe(true)
    await ctx.db.run("UPDATE users SET must_change_password = false, password_hash = (SELECT password_hash FROM users WHERE username = 'chef') WHERE id = $1", [id])
    user = await ctx.user()
  })
  it('ne se suppriment pas eux-mêmes', async () => {
    const { id } = (await ctx.db.one("SELECT id FROM users WHERE username = 'chef'"))!
    const res = await admin.api('DELETE', `/users/${id}`)
    expect([res.statusCode, res.json()]).toEqual([409, { error: { code: 'ownAccount' } }])
  })
  it('refusent une langue inconnue', async () => {
    const res = await user.api('PUT', '/account/locale', { locale: 'de' })
    expect([res.statusCode, res.json()]).toEqual([422, { errors: { locale: { code: 'choice' } } }])
  })
})

describe('fichiers', () => {
  const stored = async () => readdir(join(ctx.storage, 'filesbank')).catch(() => [])
  it('explique un envoi sans fichier et n’écrit rien', async () => {
    const before = await stored()
    const boundary = 'x'
    const res = await user.send({ method: 'POST', url: '/admin/api/files', payload: `--${boundary}\r\nContent-Disposition: form-data; name="label"\r\n\r\nSeul\r\n--${boundary}--\r\n`, headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'x-csrf-token': user.csrf } })
    expect([res.statusCode, res.json()]).toEqual([422, { errors: { file: { code: 'upload.empty' } } }])
    expect(await stored()).toEqual(before)
  })
  it('coupe les libellés trop longs et retire les caractères nuls', async () => {
    const { id } = (await user.upload('/admin/api/files', 'a.png', await png(), { label: `\0${'é'.repeat(200)}` })).json()
    expect((await ctx.db.one('SELECT label FROM files WHERE id = $1', [id]))!.label).toBe('é'.repeat(128))
  })
  it('répond proprement pour un fichier de la base absent du disque', async () => {
    const id = await add(ctx.db, 'member_files', { name: 'perdu.pdf', original_name: 'Perdu.pdf', ext: 'pdf' })
    expect((await user.get(`/admin/api/uploads/${id}/download`)).statusCode).toBe(404)
    expect((await user.get(`/admin/api/uploads/${id}/thumbnail`)).statusCode).toBe(404)
    const turned = await user.api('POST', `/uploads/${id}/image`, { action: 'left' })
    expect([turned.statusCode, turned.json()]).toEqual([422, { error: { code: 'notRotatable' } }])
    expect((await user.api('DELETE', `/uploads/${id}`)).statusCode).toBe(200)
    expect((await ctx.db.one('SELECT status FROM member_files WHERE id = $1', [id]))!.status).toBe('refused')
  })
  it('fait télécharger ce qu’un navigateur ne doit pas ouvrir, et affiche les images', async () => {
    const disposition = async (name: string, data: Buffer) => {
      const { id } = (await user.upload('/admin/api/files', name, data)).json()
      const file = (await ctx.db.one('SELECT name FROM files WHERE id = $1', [id]))!
      return (await ctx.visitor().get(`/filesbank/${file.name}`)).headers['content-disposition']
    }
    expect([await disposition('liste.csv', Buffer.from('a;b')), await disposition('vue.png', await png())]).toEqual(['attachment', undefined])
  })
  it('n’obéit pas à un nom de fichier falsifié dans la base', async () => {
    const id = await add(ctx.db, 'member_files', { name: '../filesbank/../../secret.txt', original_name: 'x', ext: 'txt' })
    const res = await user.get(`/admin/api/uploads/${id}/download`)
    expect(res.statusCode).toBeGreaterThanOrEqual(400)
    expect((await user.api('DELETE', `/uploads/${id}`)).statusCode).toBeGreaterThanOrEqual(400)
  })
  it('signale dans l’audit SEO une image qui n’existe plus', async () => {
    const { id: file } = (await user.upload('/admin/api/files', 'photo.png', await png())).json()
    const { name } = (await ctx.db.one('SELECT name FROM files WHERE id = $1', [file]))!
    const { id } = await addPage(ctx.db, { slug: 'illustree' }, `<img src="/filesbank/${name}" alt="Vue">`)
    const missing = async () => (await user.api('GET', `/seo/pages/${id}`)).json().result.checks.find((c: { code: string }) => c.code === 'filesMissing')?.status
    const present = await missing()
    await rm(join(ctx.storage, 'filesbank', name))
    expect(present).not.toBe('fail')
    expect(await missing()).toBe('fail')
  })
})

describe('aperçu et publication', () => {
  it('montre une page d’erreur, pas du JSON, si l’aperçu envoyé n’est plus valable', async () => {
    const res = await user.post('/admin/preview/pages', { title: '', template: 'default', position: 1, scope: 'public' })
    expect([res.statusCode, String(res.headers['content-type'])]).toEqual([422, 'text/html; charset=utf-8'])
    expect(await ctx.db.one("SELECT 1 FROM pages WHERE title = ''")).toBeUndefined()
  })
  it('n’audite pas une page privée', async () => {
    const space_id = await add(ctx.db, 'spaces', { name: 'S', token: 'jeton-s' })
    const { id } = await addPage(ctx.db, { slug: 'privee', scope: 'private', space_id })
    for (const method of ['GET', 'PUT'] as const) expect((await user.api(method, `/seo/pages/${id}`, method === 'PUT' ? {} : undefined)).statusCode).toBe(404)
  })
  it.each([['PUT', '/publishing/999999', {}], ['DELETE', '/publishing/999999', undefined], ['GET', '/pages/999999/versions', undefined], ['POST', '/pages/999999/restore', {}], ['PUT', '/arrangement/999999', {}], ['PUT', '/files/999999', {}], ['DELETE', '/files/999999', undefined], ['DELETE', '/pages/999999', undefined]] as const)('%s %s : inconnu, sans trace au journal', async (method, url, body) => {
    const count = async () => (await ctx.db.one('SELECT count(*)::int AS n FROM audit_log'))!.n
    const before = await count()
    const res = await admin.api(method, url, body)
    expect([res.statusCode, res.json(), await count()]).toEqual([404, { error: { code: 'notFound' } }, before])
  })
  it('ne publie aucune page si l’une d’elles n’existe pas', async () => {
    const { id } = await addPage(ctx.db, { slug: 'lot', published: false })
    expect((await admin.api('PUT', `/publishing/${id}`, { with: [999_999] })).statusCode).toBe(404)
    expect((await ctx.visitor().get('/lot')).statusCode).toBe(404)
  })
  it('annule toute la disposition si une écriture échoue', async () => {
    const { id, section, content } = await addPage(ctx.db, { slug: 'ordre' })
    await publishPages(ctx.db, [id], 'test')
    const real = ctx.app.db.tx
    vi.spyOn(ctx.app.db, 'tx').mockImplementationOnce((work) => real((q) => work({ ...q, run: (sql, params) => (sql.startsWith('UPDATE contents') ? Promise.reject(new Error('disque plein')) : q.run(sql, params)) })))
    const body = { sections: [{ id: section, position: 9 }], contents: [{ id: content, position: 9 }] }
    expect((await user.api('PUT', `/arrangement/${id}`, body)).statusCode).toBe(500)
    expect((await ctx.db.one('SELECT position FROM sections WHERE id = $1', [section]))!.position).toBe(1)
    expect((await user.api('PUT', `/arrangement/${id}`, body)).statusCode).toBe(200)
    expect((await ctx.db.one('SELECT position FROM sections WHERE id = $1', [section]))!.position).toBe(9)
  })
})
