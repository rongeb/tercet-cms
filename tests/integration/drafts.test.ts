import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Row } from '../../src/db.ts'
import { publishPages, restoreVersion } from '../../src/domain/publishing.ts'
import { add, addPage, start, type Client, type Ctx } from './helpers.ts'

let ctx: Ctx
let admin: Client
let user: Client
beforeAll(async () => { ctx = await start(); admin = await ctx.admin(); user = await ctx.user() })
afterAll(() => ctx.close())

const see = async (url: string) => (await ctx.visitor().get(url)).body
const publish = async (id: number, withPages: number[] = []) => (await admin.api('PUT', `/publishing/${id}`, { with: withPages })).json()
const state = async (id: number) => (await user.api('GET', `/pages/${id}/versions`)).json().page.state
const versions = async (id: number) => (await user.api('GET', `/pages/${id}/versions`)).json().versions as { id: number; author: string; current: boolean }[]
const edit = async (resource: string, id: number, values: Row, c = user) => {
  const current = (await c.api('GET', `/${resource}/${id}`)).json().values
  const res = await c.api('PUT', `/${resource}/${id}`, { ...current, ...values })
  expect(res.statusCode).toBe(200)
}
const snapshot = async (id: number) => (await ctx.db.one('SELECT page_snapshot($1) AS data', [id]))!.data

describe('brouillon', () => {
  it('n’apparaît nulle part en public avant la publication', async () => {
    const space = await add(ctx.db, 'spaces', { name: 'E', token: 'jeton' })
    const pages = [await addPage(ctx.db, { slug: 'vitrine', title: 'Vitrine', comment_form: true }, '<p>Texte en ligne</p>', 'blog'), await addPage(ctx.db, { slug: 'prive', scope: 'private', space_id: space }, '<p>Texte en ligne</p>')]
    for (const [i, { id, section, content }] of pages.entries()) {
      await edit('pages', id, { title: 'SECRET', slug: `secret-${i}`, contact_form: true })
      await edit('sections', section, { title: 'SECRET' })
      await edit('contents', content, { title: 'SECRET', subtitle: 'SECRET', html: '<p>SECRET</p>', ...(i ? {} : { image: '/filesbank/SECRET.jpg', author: 'SECRET', themes: 'SECRET' }) })
      expect((await user.api('POST', '/contents', { type: 'content', section_id: section, title: 'SECRET', position: 5, html: 'SECRET' })).statusCode).toBe(200)
      expect((await user.api('POST', '/sections', { page_id: id, title: 'SECRET', position: 5 })).statusCode).toBe(200)
    }
    const { id } = pages[0]!
    const seo = (await user.api('GET', `/seo/pages/${id}`)).json().values
    expect((await user.api('PUT', `/seo/pages/${id}`, { ...seo, title: 'SECRET', description: 'SECRET', summary: 'SECRET', og_image: '/SECRET.jpg', faq: [{ question: 'SECRET', answer: 'SECRET' }], metas: 'x = SECRET' })).statusCode).toBe(200)
    await user.api('POST', '/pages', { title: 'SECRET', slug: 'secret-neuve', template: 'default', position: 0, scope: 'public' })

    const member = ctx.visitor()
    const { hashPassword } = await import('../../src/security/password.ts')
    await add(ctx.db, 'members', { space_id: space, email: 'ana@site.test', password_hash: await hashPassword('cheval agrafe correct pile'), validated: true })
    await member.loginMember('jeton', 'ana@site.test')
    const post = (url: string) => ({ method: 'POST' as const, url, payload: { search: 'secret' }, headers: { 'x-csrf-token': member.csrf } })
    const answers = [
      ...await Promise.all(['/', '/vitrine', '/vitrine?envoye=contact', '/recherche?q=texte', '/sitemap.xml', '/llms.txt', '/robots.txt', '/api/pages', '/api/pages/vitrine'].map((u) => ctx.visitor().get(u))),
      ...await Promise.all(['/espace/accueil', '/espace/page/prive', '/espace/mes-informations', '/api/space/pages', '/api/space/pages/prive'].map((u) => member.get(u))),
      await ctx.visitor().send(post('/api/search')), await member.send(post('/api/space/search')),
    ]
    for (const res of answers) {
      expect([res.raw.req.url, res.statusCode]).toEqual([res.raw.req.url, 200])
      expect(res.body).not.toMatch(/secret/i)
    }
    for (const u of ['/secret-0', '/secret-neuve', '/api/pages/secret-0']) expect((await ctx.visitor().get(u)).statusCode).toBe(404)
    expect((await member.get('/espace/page/secret-1')).statusCode).toBe(404)
    // The contact form is only open in the draft.
    expect(await see('/vitrine')).toContain('Texte en ligne')
    expect(await see('/vitrine')).not.toContain('/vitrine/contact')

    expect(await state(id)).toBe('changed')
    expect(await publish(id)).toEqual({ published: true, linked: [] })
    expect(await state(id)).toBe('live')
    expect(await see('/secret-0')).toContain('<p>SECRET</p>')
    expect((await ctx.visitor().get('/vitrine')).statusCode).toBe(404)
  })

  it('copie toutes les colonnes : une colonne ajoutée plus tard ne peut pas être oubliée', async () => {
    const { id, section, content } = await addPage(ctx.db, { slug: 'colonnes', template: 'blog', contact_form: true, comment_form: true, position: 7 })
    await ctx.db.run("UPDATE contents SET subtitle = 'a', image = '/b', image2 = '/c', author = 'd', themes = 'e', text1 = 'f', text2 = 'g', text3 = 'h', gps = '[{\"latitude\": 1}]' WHERE id = $1", [content])
    await ctx.db.run(`INSERT INTO page_seo (page_id, title, faq) VALUES ($1, 't', '[{"question":"q","answer":"r"}]')`, [id])
    await add(ctx.db, 'page_metas', { page_id: id, name: 'n', value: 'v' })
    await publishPages(ctx.db, [id], 'x')
    for (const [table, where, value] of [['pages', 'id', id], ['page_seo', 'page_id', id], ['page_metas', 'page_id', id], ['sections', 'id', section], ['contents', 'id', content]] as const) {
      const draft = (await ctx.db.one(`SELECT to_jsonb(t) AS r FROM ${table} t WHERE ${where} = $1`, [value]))!.r
      const live = (await ctx.db.one(`SELECT to_jsonb(t) AS r FROM live_${table} t WHERE ${where} = $1`, [value]))!.r
      expect(live).toMatchObject(draft)
    }
    // And the restore puts them all back.
    const before = await snapshot(id)
    const version = (await versions(id))[0]!.id
    await ctx.db.run('DELETE FROM sections WHERE page_id = $1', [id])
    await ctx.db.run("UPDATE pages SET title = 'x', slug = 'x-y', template = 'default', position = 1, contact_form = false, comment_form = false WHERE id = $1", [id])
    await ctx.db.run('DELETE FROM page_seo WHERE page_id = $1', [id])
    await ctx.db.run('DELETE FROM page_metas WHERE page_id = $1', [id])
    expect(await ctx.db.tx((q) => restoreVersion(q, id, version))).toBe(true)
    expect(await snapshot(id)).toEqual(before)
    expect(await state(id)).toBe('live')
  })
  it('un enregistrement sans changement n’est pas une modification à publier', async () => {
    const { id, content } = await addPage(ctx.db, { slug: 'pareil' })
    await edit('contents', content, {})
    expect(await state(id)).toBe('live')
  })
})

describe('publication', () => {
  it('est réservée aux administrateurs, suppression d’une page en ligne comprise', async () => {
    const space = await add(ctx.db, 'spaces', { name: 'F', token: 'jeton-f' })
    const { id } = await addPage(ctx.db, { slug: 'gardee', scope: 'private', space_id: space })
    expect((await user.api('PUT', `/publishing/${id}`, {})).statusCode).toBe(403)
    expect((await user.api('DELETE', `/publishing/${id}`)).statusCode).toBe(403)
    for (const url of [`/pages/${id}`, `/spaces/${space}`]) {
      const res = await user.api('DELETE', url)
      expect([res.statusCode, res.json()]).toEqual([409, { error: { code: 'deleteLive' } }])
    }
    expect((await admin.api('DELETE', `/publishing/${id}`)).statusCode).toBe(200)
    expect(await state(id)).toBe('draft')
    expect((await admin.api('DELETE', `/publishing/${id}`)).statusCode).toBe(404)
    expect((await user.api('DELETE', `/pages/${id}`)).statusCode).toBe(200)
  })
  it('signale les pages à publier ensemble quand un contenu a changé de page', async () => {
    const [a, b] = [await addPage(ctx.db, { slug: 'depart', title: 'Départ' }, '<p>Voyageur</p>'), await addPage(ctx.db, { slug: 'arrivee', title: 'Arrivée' }, '<p>Fixe</p>')]
    await edit('contents', a.content, { section_id: b.section })
    expect(await publish(b.id)).toEqual({ published: false, linked: [{ id: a.id, title: 'Départ' }] })
    expect(await publish(a.id)).toEqual({ published: false, linked: [{ id: b.id, title: 'Arrivée' }] })
    expect([await see('/depart'), await see('/arrivee')].map((h) => h.includes('Voyageur'))).toEqual([true, false])
    expect(await publish(b.id, [a.id])).toEqual({ published: true, linked: [] })
    expect([await see('/depart'), await see('/arrivee')].map((h) => h.includes('Voyageur'))).toEqual([false, true])
  })
  it('échange les adresses de deux pages', async () => {
    const [a, b] = [await addPage(ctx.db, { slug: 'un', title: 'Un' }), await addPage(ctx.db, { slug: 'deux', title: 'Deux' })]
    await edit('pages', a.id, { slug: 'trois' })
    await edit('pages', b.id, { slug: 'un' })
    expect(await publish(b.id)).toEqual({ published: false, linked: [{ id: a.id, title: 'Un' }] })
    expect((await publish(b.id, [a.id])).published).toBe(true)
    expect(await see('/un')).toContain('<h1>Deux</h1>')
  })
  it('garde en ligne un article supprimé du brouillon, avec ses commentaires', async () => {
    const { id, content } = await addPage(ctx.db, { slug: 'commentee', comment_form: true }, '<p>Article</p>', 'blog')
    const comment = await add(ctx.db, 'comments', { page_id: id, content_id: content, name: 'Léa', body: 'Très bien', status: 'visible' })
    expect((await user.api('DELETE', `/contents/${content}`)).statusCode).toBe(200)
    expect(await see('/commentee')).toContain('Très bien')
    await edit('comments', comment, { body: 'Très bien !' })
    expect((await user.api('GET', '/comments')).json().rows).toContainEqual(expect.objectContaining({ id: comment, article: 'Contenu' }))
    await publish(id)
    expect(await see('/commentee')).not.toContain('Très bien')
    // Article gone everywhere: the comment can still be moderated, and comes back if the article is restored.
    await edit('comments', comment, { email: 'lea@site.test' })
    await user.api('POST', `/pages/${id}/restore`, { version: (await versions(id)).at(-1)!.id })
    await publish(id)
    expect(await see('/commentee')).toContain('Très bien !')
  })
  it('signale une image encore utilisée en ligne', async () => {
    const { content } = await addPage(ctx.db, { slug: 'image' }, '<p><img src="/filesbank/photo.png"></p>')
    const file = await add(ctx.db, 'files', { name: 'photo.png', ext: 'png' })
    await edit('contents', content, { html: '<p></p>' })
    expect((await user.api('GET', `/files/${file}/usage`)).json()).toEqual({ live: true, contents: [{ id: content, title: 'Contenu' }] })
  })
})

describe('modification pendant une publication', () => {
  /** Pauses the publication between the copy for the history and going online: another transaction holds the same address. */
  async function during(slug: string, act: (page: { id: number; content: number }) => Promise<unknown>) {
    const page = await addPage(ctx.db, { slug })
    const other = await addPage(ctx.db, { slug: `${slug}-autre` })
    await ctx.db.run("INSERT INTO page_seo (page_id, title) VALUES ($1, 'Avant')", [page.id])
    await ctx.db.run('DELETE FROM live_pages WHERE id = ANY($1)', [[page.id, other.id]])
    let publishing: Promise<unknown> | undefined
    let acting: Promise<unknown> | undefined
    await ctx.db.dryRun(async (q) => {
      await q.run(`INSERT INTO live_pages SELECT p.id, p.title, $2, p.position, p.scope, p.space_id, p.template, p.contact_form, p.comment_form, p.update_form, p.upload_form, p.created_at, p.updated_at, v.id
        FROM pages p JOIN page_versions v ON v.page_id = p.id WHERE p.id = $1`, [other.id, slug])
      publishing = publish(page.id)
      await expect.poll(async () => (await ctx.db.one("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'"))!.n).toBe(1)
      acting = act(page)
      await Promise.race([acting, new Promise((done) => setTimeout(done, 400))])
    })
    expect(await publishing).toEqual({ published: true, linked: [] })
    await acting
    const { data } = (await ctx.db.one('SELECT v.data FROM live_pages l JOIN page_versions v ON v.id = l.version_id WHERE l.id = $1', [page.id]))!
    const live = await ctx.db.rows('SELECT c.id FROM live_contents c JOIN live_sections s ON s.id = c.section_id WHERE s.page_id = $1', [page.id])
    const seo = await ctx.db.one('SELECT title FROM live_page_seo WHERE page_id = $1', [page.id])
    // The site shows exactly the version recorded in the history; the change waits for the next publication.
    expect({ contents: live.map((c) => c.id), seo: seo?.title }).toEqual({ contents: data.contents.map((c: Row) => c.id), seo: data.seo?.title })
    expect(await state(page.id)).toBe('changed')
  }
  it('supprimer un contenu', () => during('pendant-a', ({ content }) => user.api('DELETE', `/contents/${content}`)))
  it('enregistrer la fiche SEO', () => during('pendant-b', async ({ id }) => {
    const { values } = (await user.api('GET', `/seo/pages/${id}`)).json()
    return user.api('PUT', `/seo/pages/${id}`, { ...values, title: 'Titre SEO' })
  }))
})

describe('historique', () => {
  it('annule les modifications et restaure une ancienne version sans toucher au site', async () => {
    const { id, content, section } = await addPage(ctx.db, { slug: 'histoire' }, '<p>Version 1</p>')
    await edit('contents', content, { html: '<p>Version 2</p>' })
    await publish(id)
    await edit('contents', content, { html: '<p>Version 3</p>' })
    await user.api('POST', '/contents', { type: 'content', section_id: section, title: 'En trop', position: 2, html: '' })
    const list = await versions(id)
    expect(list.map((v) => [v.author, v.current])).toEqual([['chef', true], ['test', false]])

    expect((await user.api('POST', `/pages/${id}/restore`, { version: list[0]!.id })).statusCode).toBe(200)
    expect(await state(id)).toBe('live')
    expect((await user.api('GET', `/contents/${content}`)).json().values.html).toBe('<p>Version 2</p>')

    expect((await user.api('POST', `/pages/${id}/restore`, { version: list[1]!.id })).statusCode).toBe(200)
    expect(await see('/histoire')).toContain('Version 2')
    expect((await user.get(`/admin/seo/preview/${id}`)).body).toContain('Version 1')
    await publish(id)
    expect(await see('/histoire')).toContain('Version 1')
  })
  it('refuse la version d’une autre page et une adresse déjà prise', async () => {
    const [a, b] = [await addPage(ctx.db, { slug: 'ha' }), await addPage(ctx.db, { slug: 'hb' })]
    const version = (await versions(a.id))[0]!.id
    expect((await user.api('POST', `/pages/${b.id}/restore`, { version })).statusCode).toBe(404)
    await edit('pages', a.id, { slug: 'hc' })
    await edit('pages', b.id, { slug: 'ha' })
    const before = await snapshot(a.id)
    expect((await user.api('POST', `/pages/${a.id}/restore`, { version })).json().errors).toEqual({ slug: { code: 'slugTaken' } })
    expect(await snapshot(a.id)).toEqual(before)
  })
  it('laisse dans l’autre page un contenu déplacé', async () => {
    const [a, b] = [await addPage(ctx.db, { slug: 'ma' }, '<p>Partagé</p>'), await addPage(ctx.db, { slug: 'mb' })]
    await edit('contents', a.content, { section_id: b.section })
    await user.api('POST', `/pages/${a.id}/restore`, { version: (await versions(a.id))[0]!.id })
    const pages = await ctx.db.rows("SELECT s.page_id FROM contents c JOIN sections s ON s.id = c.section_id WHERE c.html = '<p>Partagé</p>' ORDER BY 1")
    expect(pages.map((p) => p.page_id)).toEqual([a.id, b.id])
  })
  it('garde les 20 dernières versions', async () => {
    const { id, content } = await addPage(ctx.db, { slug: 'longue' })
    for (let i = 0; i < 22; i++) {
      await ctx.db.run('UPDATE contents SET title = $1 WHERE id = $2', [`v${i}`, content])
      await publishPages(ctx.db, [id], 'x')
    }
    await publishPages(ctx.db, [id], 'x')
    expect(await versions(id)).toHaveLength(20)
  })
})
