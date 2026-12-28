import { gunzipSync, gzipSync, brotliDecompressSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { addPage, start, type Ctx } from './helpers.ts'

let ctx: Ctx
beforeAll(async () => {
  ctx = await start({}, { env: { PAGE_CACHE: 'on' } })
  await addPage(ctx.db, { slug: 'longue' }, `<p>${'Un texte assez long pour être compressé. '.repeat(100)}</p>`)
  await vi.waitUntil(() => ctx.app.pageCache.connected)
  await new Promise((r) => setTimeout(r, 200))
})
afterAll(() => ctx.close())
const get = (url: string, encoding = 'gzip, br', headers = {}) => ctx.app.inject({ url, headers: { 'accept-encoding': encoding, ...headers } })

describe('compression', () => {
  it('réduit pages, styles et scripts', async () => {
    const plain = await get('/longue', 'identity')
    expect(plain.headers['content-encoding']).toBeUndefined()
    // Twice: without the cache, then with it.
    for (const pass of [1, 2]) {
      const res = await get('/longue')
      expect([pass, res.headers['content-encoding'], brotliDecompressSync(res.rawPayload).toString()]).toEqual([pass, 'br', plain.body])
      expect(res.headers.vary).toMatch(/accept-encoding/i)
      expect(res.rawPayload.length).toBeLessThan(plain.rawPayload.length / 2)
    }
    const css = await get('/vendor/bootstrap/css/bootstrap.min.css', 'gzip')
    expect(css.headers['content-encoding']).toBe('gzip')
    expect(gunzipSync(css.rawPayload).toString()).toBe((await get('/vendor/bootstrap/css/bootstrap.min.css', 'identity')).body)
  })
  it('garde les réponses 304', async () => {
    const { etag } = (await get('/longue')).headers
    for (const encoding of ['br', 'identity']) expect((await get('/longue', encoding, { 'if-none-match': String(etag) })).statusCode).toBe(304)
  })
  it('laisse telles quelles les réponses qui contiennent un jeton de session', async () => {
    const c = await ctx.admin()
    for (const url of ['/admin/api/session', '/admin/api/pages', '/admin/api/audit', '/espace/mot-de-passe-oublie']) {
      const res = await c.send({ method: 'GET', url, headers: { 'accept-encoding': 'gzip, br' } })
      expect([url, res.statusCode, res.headers['content-encoding']]).toEqual([url, 200, undefined])
    }
  })
  it('refuse de décompresser une requête', async () => {
    const payload = gzipSync(JSON.stringify({ name: 'x'.repeat(100_000) }))
    const res = await ctx.app.inject({ method: 'POST', url: '/longue/contact', payload, headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' } })
    expect(res.statusCode).toBe(400)
  })
})
