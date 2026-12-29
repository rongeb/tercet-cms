import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { addPage, start, type Ctx } from './helpers.ts'

let ctx: Ctx
let id = 0
beforeAll(async () => {
  ctx = await start({}, { env: { PAGE_CACHE: 'on' } })
  id = (await addPage(ctx.db, { slug: 'cave', title: 'Cave' }, '<p>Première version</p>')).id
  await addPage(ctx.db, { slug: 'contact-page', title: 'Contact', contact_form: true, position: 2 })
  await vi.waitUntil(() => ctx.app.pageCache.connected)
  // The notifications of the inserts above may still arrive.
  await new Promise((r) => setTimeout(r, 200))
})
afterAll(() => ctx.close())
const get = (url: string, headers = {}) => ctx.visitor().send({ method: 'GET', url, headers })

describe('cache des pages publiques', () => {
  it('ne refait pas le rendu et répond 304', async () => {
    const render = vi.spyOn(ctx.app.liquid, 'renderFile')
    const first = await get('/cave')
    const again = await get('/cave')
    expect(render).toHaveBeenCalledTimes(1)
    render.mockRestore()
    expect(again.body).toBe(first.body)
    expect(first.headers['cache-control']).toBe('no-cache')
    const same = await get('/cave', { 'if-none-match': String(first.headers.etag) })
    expect([same.statusCode, same.body]).toEqual([304, ''])
  })
  it('garde le cache à l’enregistrement et montre aussitôt une publication', async () => {
    const c = await ctx.admin()
    await get('/cave')
    const { id: content } = (await ctx.db.one("SELECT id FROM contents WHERE html LIKE '%Première%'"))!
    const { values } = (await c.api('GET', `/contents/${content}`)).json()
    expect((await c.api('PUT', `/contents/${content}`, { ...values, html: '<p>Deuxième version</p>' })).statusCode).toBe(200)
    const { size } = ctx.app.pageCache
    expect(size).toBeGreaterThan(0)
    expect((await get('/cave')).body).toContain('Première version')
    await c.api('PUT', `/publishing/${id}`, {})
    expect((await get('/cave')).body).toContain('Deuxième version')
  })
  it('se vide après une modification faite directement en base', async () => {
    await get('/cave')
    await ctx.db.run("UPDATE live_pages SET title = 'Chai' WHERE id = $1", [id])
    await expect.poll(async () => (await get('/cave')).body.includes('Chai')).toBe(true)
  })
  it('retire aussitôt une page dépubliée et ne garde pas les adresses inconnues', async () => {
    const c = await ctx.admin()
    expect((await get('/cave')).statusCode).toBe(200)
    await c.api('DELETE', `/publishing/${id}`)
    expect((await get('/cave')).statusCode).toBe(404)
    await c.api('PUT', `/publishing/${id}`, {})
    const before = ctx.app.pageCache.size
    for (const u of ['/inconnue-1', '/inconnue-2']) expect((await get(u)).statusCode).toBe(404)
    expect(ctx.app.pageCache.size).toBeLessThanOrEqual(before)
  })
  it('donne à chaque visiteur un jeton de formulaire neuf', async () => {
    const token = (html: string) => /name="form_token" value="([^"]+)"/.exec(html)![1]!
    const first = await get('/contact-page')
    expect(first.headers.etag).toBeUndefined()
    await new Promise((r) => setTimeout(r, 5))
    const second = token((await get('/contact-page')).body)
    expect(second).not.toBe(token(first.body))
    const sent = await ctx.visitor().post('/contact-page/contact', { form_token: second, name: 'Léa', email: 'lea@site.test', body: 'Bonjour' })
    expect(sent.statusCode).toBe(303)
    expect((await get('/contact-page?sent=contact')).body).toContain('message has been sent')
    expect((await get('/contact-page')).body).not.toContain('message has been sent')
  })
  it('se vide à la demande', async () => {
    const c = await ctx.admin()
    await get('/contact-page')
    expect((await c.api('GET', '/cache')).json()).toMatchObject({ enabled: true, connected: true })
    expect((await c.api('DELETE', '/cache')).statusCode).toBe(200)
    expect((await c.api('GET', '/cache')).json().pages).toBe(0)
  })
  it('se suspend si la liaison avec PostgreSQL est coupée, puis reprend', async () => {
    await ctx.db.rows("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND query ILIKE 'LISTEN%'")
    await expect.poll(() => ctx.app.pageCache.connected).toBe(false)
    expect((await get('/cave')).statusCode).toBe(200)
    expect(ctx.app.pageCache.size).toBe(0)
    await expect.poll(() => ctx.app.pageCache.connected, { timeout: 8000 }).toBe(true)
  })
})
