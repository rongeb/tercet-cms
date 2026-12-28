import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { add, addPage, start, type Ctx } from './helpers.ts'

let ctx: Ctx
beforeAll(async () => { ctx = await start(); await addPage(ctx.db, { slug: 'index', title: 'Accueil' }) })
afterAll(() => ctx.close())
const get = (url: string, headers = {}) => ctx.app.inject({ url, headers })

describe('réponses d’erreur', () => {
  it('ont la forme attendue par chaque partie du site', async () => {
    const [html, api, admin] = [await get('/absente'), await get('/api/pages/absente'), await get('/admin/api/session/absente')]
    expect([html.statusCode, api.statusCode, admin.statusCode]).toEqual([404, 404, 404])
    expect(html.headers['content-type']).toContain('text/html')
    expect(html.body).toContain('content="noindex"')
    expect(api.json()).toEqual({ error: expect.any(String) })
    expect(admin.json()).toEqual({ error: { code: 'notFound' } })
    expect((await get('/absente', { accept: 'application/json' })).json()).toEqual(api.json())
  })
  it('ne révèlent rien d’une panne de la base, dont le site se remet seul', async () => {
    const admin = await ctx.admin()
    await ctx.db.run('ALTER TABLE live_pages RENAME TO live_pages_perdue')
    try {
      const answers = [await get('/index'), await get('/api/pages'), await admin.api('GET', '/pages')]
      for (const res of answers) {
        expect(res.statusCode).toBe(500)
        expect(res.body).not.toMatch(/live_pages|SELECT|relation|node_modules|\.ts\b/)
      }
      expect(answers[1]!.json()).toEqual({ error: expect.any(String) })
      expect(answers[2]!.json()).toEqual({ error: { code: 'server' } })
    } finally { await ctx.db.run('ALTER TABLE live_pages_perdue RENAME TO live_pages') }
    expect([(await get('/index')).statusCode, (await admin.api('GET', '/pages')).statusCode]).toEqual([200, 200])
  })
  it.each([
    ['un corps trop gros', '/api/search', 'application/json', JSON.stringify({ search: 'a'.repeat(1024 * 1024) }), 413],
    ['un format inconnu', '/api/search', 'application/xml', '<a/>', 415],
    ['un JSON illisible', '/api/search', 'application/json', '{"search":', 400],
  ])('refusent %s', async (_name, url, type, payload, expected) => {
    const res = await ctx.app.inject({ method: 'POST', url, payload, headers: { 'content-type': type } })
    expect([res.statusCode, res.json()]).toEqual([expected, { error: expect.any(String) }])
  })
  it('refusent une méthode non prévue', async () => {
    for (const method of ['PUT', 'DELETE', 'PATCH'] as const) expect([method, (await ctx.app.inject({ method, url: '/api/pages' })).statusCode]).toEqual([method, 404])
  })
})

describe('en-têtes de sécurité', () => {
  it.each(['/index', '/absente', '/api/pages', '/admin/login', '/admin/api/session', '/espace', '/assets/site.css'])('sont présents sur %s', async (url) => {
    const { headers } = await get(url)
    expect(headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'strict-origin-when-cross-origin', 'permissions-policy': expect.stringContaining('camera=()') })
    const csp = String(headers['content-security-policy'])
    for (const rule of ["default-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'"]) expect(csp).toContain(rule)
    expect(/script-src ([^;]*)/.exec(csp)![1]).toBe("'self'")
    // Without https, this header would lock the developer out of localhost.
    expect(headers['strict-transport-security']).toBeUndefined()
  })
  it('gardent l’extranet et les réponses personnelles hors des moteurs et des caches', async () => {
    const login = await get('/espace')
    expect([login.headers['x-robots-tag'], login.headers['cache-control']]).toEqual(['noindex, nofollow', 'no-store'])
    expect((await get('/admin/api/session')).headers['cache-control']).toBe('no-store')
  })
})

describe('état du serveur', () => {
  it('suit celui de la base', async () => {
    expect((await get('/health')).json()).toEqual({ status: 'ok' })
    vi.spyOn(ctx.app.db, 'one').mockRejectedValueOnce(new Error('connexion perdue vers 10.0.0.5'))
    const broken = await get('/health')
    expect(broken.statusCode).toBe(500)
    expect(broken.body).not.toContain('10.0.0.5')
  })
})

describe('ménage régulier', () => {
  it('efface les sessions et les liens expirés, et survit à une panne', async () => {
    const timers = vi.spyOn(globalThis, 'setInterval')
    const site = await start()
    const purge = timers.mock.calls.find(([, delay]) => delay === 15 * 60_000)![0] as () => void
    timers.mockRestore()
    try {
      const space_id = await add(site.db, 'spaces', { name: 'S', token: 'jeton' })
      const member = await add(site.db, 'members', { space_id, email: 'ana@site.test', password_hash: 'x' })
      for (const [key, delay] of [['01', '-1 minute'], ['02', '1 hour']]) {
        await site.db.run("INSERT INTO sessions (sid_hash, data, expires_at) VALUES (decode($1, 'hex'), '{}', now() + $2::interval)", [key, delay])
        await site.db.run("INSERT INTO password_resets (token_hash, member_id, expires_at) VALUES (decode($1, 'hex'), $2, now() + $3::interval)", [key, member, delay])
      }
      const left = () => site.db.rows("SELECT encode(sid_hash, 'hex') AS k FROM sessions UNION ALL SELECT encode(token_hash, 'hex') FROM password_resets")
      vi.spyOn(site.app.db, 'run').mockRejectedValueOnce(new Error('base arrêtée'))
      purge()
      purge()
      await expect.poll(left).toEqual([{ k: '02' }, { k: '02' }])
      expect((await site.app.inject('/health')).statusCode).toBe(200)
    } finally { await site.close() }
  })
})

describe('limites', () => {
  it('annoncent quand réessayer', async () => {
    const strict = await start({ login: 1 })
    try {
      const visitor = strict.visitor()
      await visitor.login('chef', 'faux')
      const refused = await visitor.api('POST', '/login', { username: 'chef', password: 'faux' })
      expect([refused.statusCode, refused.json()]).toEqual([429, { error: { code: 'tooManyRequests' } }])
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0)
      expect(Number(refused.headers['retry-after'])).toBeLessThanOrEqual(15 * 60)
    } finally { await strict.close() }
  })
  it('ne se contournent pas en inventant une adresse IP', async () => {
    const strict = await start({ login: 2 })
    try {
      const visitor = strict.visitor()
      await visitor.api('GET', '/session')
      const tries = []
      for (let i = 1; i <= 3; i++) tries.push((await visitor.api('POST', '/login', { username: 'chef', password: 'faux' }, { headers: { 'x-forwarded-for': `198.51.100.${i}` } })).statusCode)
      expect(tries).toEqual([401, 401, 429])
      expect(await strict.db.rows('SELECT DISTINCT ip FROM audit_log')).toEqual([{ ip: '127.0.0.1' }])
    } finally { await strict.close() }
  })
  it('freinent la recherche d’adresses au hasard, sans fermer le site', async () => {
    const from = (url: string) => ctx.app.inject({ url, remoteAddress: '192.0.2.9' })
    const statuses = await Promise.all(Array.from({ length: 61 }, (_, i) => from(`/dossier/essai-${i}`).then((r) => r.statusCode)))
    expect(statuses.filter((s) => s === 404)).toHaveLength(60)
    expect(statuses.filter((s) => s === 429)).toHaveLength(1)
    expect((await from('/index')).statusCode).toBe(200)
  })
})

describe('en production, derrière un serveur https', () => {
  let site: Ctx
  const PROXY = '10.1.2.3'
  const call = (options: object, remoteAddress = PROXY) => site.app.inject({ remoteAddress, ...options, headers: { 'x-forwarded-proto': 'https', 'x-forwarded-for': '203.0.113.7', ...(options as { headers?: object }).headers } })
  beforeAll(async () => { site = await start({}, { env: { NODE_ENV: 'production', PUBLIC_URL: 'https://site.test', TRUST_PROXY: PROXY } }); await addPage(site.db, { slug: 'index' }) })
  afterAll(() => site.close())

  it('impose https au navigateur', async () => {
    const { headers } = await call({ url: '/index' })
    expect(headers['strict-transport-security']).toMatch(/^max-age=31536000/)
    expect(headers['content-security-policy']).toContain('upgrade-insecure-requests')
  })
  it('pose un cookie que seul ce site, en https, peut lire et écrire', async () => {
    const res = await call({ url: '/admin/api/session' })
    expect(String(res.headers['set-cookie'])).toMatch(/^__Host-tercet=[^;]+;(?=.*Path=\/(;|$))(?=.*HttpOnly)(?=.*Secure)(?=.*SameSite=Lax)(?!.*Domain)/)
  })
  it('n’envoie pas ce cookie sur une liaison en clair', async () => {
    expect((await call({ url: '/admin/api/session', headers: { 'x-forwarded-proto': 'http' } })).headers['set-cookie']).toBeUndefined()
  })
  it('n’accepte une écriture que de sa propre adresse', async () => {
    const search = (origin: string) => call({ method: 'POST', url: '/api/search', payload: { search: 'texte' }, headers: { origin } }).then((r) => r.statusCode)
    expect([await search('https://site.test'), await search('http://site.test'), await search('https://site.test.evil.test'), await search('null')]).toEqual([200, 403, 403, 403])
  })
  it('ne croit l’adresse IP transmise que si elle vient du serveur de confiance', async () => {
    const attempt = async (remoteAddress: string) => {
      const first = await call({ url: '/admin/api/session' }, remoteAddress)
      const cookie = String(first.headers['set-cookie']).split(';')[0]!
      await call({ method: 'POST', url: '/admin/api/login', payload: { username: remoteAddress, password: 'x' }, headers: { cookie, 'x-csrf-token': first.json().csrf } }, remoteAddress)
      return (await site.db.one('SELECT ip FROM audit_log WHERE username = $1', [remoteAddress]))?.ip
    }
    expect(await attempt(PROXY)).toBe('203.0.113.7')
    // Without trust, the request is not in https either: no session, hence no login.
    expect(await attempt('192.0.2.66')).toBeUndefined()
  })
})

describe('fichiers pour les moteurs', () => {
  it('ne citent que les pages publiques à indexer, et rien quand le site est exclu', async () => {
    const hidden = await addPage(ctx.db, { slug: 'hors-index', published: false })
    await ctx.db.run('INSERT INTO page_seo (page_id, noindex) VALUES ($1, true)', [hidden.id])
    const admin = await ctx.admin()
    expect((await admin.api('PUT', `/publishing/${hidden.id}`, {})).statusCode).toBe(200)
    const map = async () => (await get('/sitemap.xml')).body
    expect((await get('/hors-index')).body).toContain('noindex')
    expect(await map()).toContain('http://localhost:3000/')
    expect(await map()).not.toContain('hors-index')
    await ctx.db.run('UPDATE seo_settings SET indexable = false')
    expect(await map()).not.toContain('<loc>')
  })
})
