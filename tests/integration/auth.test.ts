import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hashPassword } from '../../src/security/password.ts'
import { Client, PASSWORD, add, start, type Ctx } from './helpers.ts'

let ctx: Ctx
beforeAll(async () => { ctx = await start() })
afterAll(() => ctx.close())
const status = async (c: Client, url = '/dashboard') => (await c.api('GET', url)).statusCode

describe('connexion au back-office', () => {
  it('ouvre une session neuve et protège le cookie', async () => {
    const c = ctx.visitor()
    await c.api('GET', '/session')
    const before = c.cookie
    const res = await c.login('CHEF')
    expect(res.json().user).toEqual({ id: expect.any(Number), username: 'chef', role: 'admin', locale: null, mustChangePassword: false, hasPassword: true })
    expect(c.cookie).not.toBe(before)
    const set = String(res.headers['set-cookie'])
    expect(set).toMatch(/HttpOnly/)
    expect(set).toMatch(/SameSite=Lax/)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(await status(c)).toBe(200)
    // Session fixation: the old cookie gives no access.
    const thief = ctx.visitor()
    thief.cookie = before
    expect(await status(thief)).toBe(401)
  })
  it('donne la même réponse pour un compte inconnu et un mauvais mot de passe', async () => {
    const bodies = []
    for (const name of ['chef', 'inconnu', "' OR 1=1 --"]) {
      const res = await ctx.visitor().login(name, 'mauvais')
      expect(res.statusCode).toBe(401)
      bodies.push(res.body)
    }
    expect(new Set(bodies)).toEqual(new Set(['{"error":{"code":"credentials"}}']))
  })
  it('impose le remplacement d’un mot de passe trop faible', async () => {
    await add(ctx.db, 'users', { username: 'ancien', password_hash: await hashPassword('lgvcmsAdmin'), role: 'admin' })
    const c = ctx.visitor()
    expect((await c.login('ancien', 'lgvcmsAdmin')).json().user.mustChangePassword).toBe(true)
    expect((await c.api('GET', '/users')).json()).toEqual({ error: { code: 'passwordChange' } })
    const change = (password: string, confirm = password, current = 'lgvcmsAdmin') => c.api('PUT', '/account/password', { current, password, confirm })
    expect((await change('court')).json().errors.password.code).toBe('password.short')
    expect((await change(PASSWORD, 'autre')).json().errors).toEqual({ confirm: { code: 'password.mismatch' } })
    expect((await change(PASSWORD, PASSWORD, 'faux')).json().errors).toEqual({ current: { code: 'password.current' } })
    expect((await change(PASSWORD)).json().user.mustChangePassword).toBe(false)
    expect(await status(c, '/users')).toBe(200)
  })
  it('ferme les autres sessions quand le mot de passe change', async () => {
    const [a, b] = [await ctx.user(), await ctx.user()]
    const next = 'nouvelle phrase bien longue'
    expect((await a.api('PUT', '/account/password', { current: PASSWORD, password: next, confirm: next })).statusCode).toBe(200)
    expect([await status(a), await status(b)]).toEqual([200, 401])
    expect((await a.api('PUT', '/account/password', { current: next, password: PASSWORD, confirm: PASSWORD })).statusCode).toBe(200)
  })
  it('rend le cookie inutilisable après déconnexion', async () => {
    const c = await ctx.user()
    const copy = new Client(ctx.app)
    copy.cookie = c.cookie
    expect((await c.api('POST', '/logout')).statusCode).toBe(200)
    expect(await status(copy)).toBe(401)
  })
  it('retire aussitôt les droits d’un compte supprimé', async () => {
    const id = await add(ctx.db, 'users', { username: 'parti', password_hash: (await ctx.db.one("SELECT password_hash FROM users WHERE username = 'chef'"))!.password_hash })
    const c = ctx.visitor()
    await c.login('parti')
    await ctx.db.run('DELETE FROM users WHERE id = $1', [id])
    expect(await status(c)).toBe(401)
  })
  it('expire une session', async () => {
    const c = await ctx.user()
    await ctx.db.run("UPDATE sessions SET expires_at = now() - interval '1 second'")
    expect(await status(c)).toBe(401)
  })
  it("ne stocke pas l'identifiant de session en clair", async () => {
    const c = await ctx.user()
    const id = decodeURIComponent(c.cookie.slice(4)).split('.')[0]!
    const rows = await ctx.db.rows("SELECT encode(sid_hash, 'escape') AS h FROM sessions")
    expect(rows.some((r) => r.h.includes(id))).toBe(false)
  })
})

describe('langue', () => {
  it('est l’anglais par défaut et suit le compte', async () => {
    const v = ctx.visitor()
    expect((await v.api('GET', '/session')).json()).toMatchObject({ user: null, defaultLocale: 'en' })
    const c = await ctx.user()
    expect((await c.api('PUT', '/account/locale', { locale: 'xx' })).statusCode).toBe(422)
    expect((await c.api('PUT', '/account/locale', { locale: 'fr' })).statusCode).toBe(200)
    expect((await (await ctx.user()).api('GET', '/session')).json().user.locale).toBe('fr')
    expect((await (await ctx.admin()).api('GET', '/session')).json().user.locale).toBeNull()
  })
})

describe('CSRF', () => {
  it('refuse une écriture sans jeton, avec un faux jeton ou le jeton d’un autre', async () => {
    const [c, other] = [await ctx.admin(), await ctx.user()]
    for (const csrf of [null, 'faux', other.csrf]) {
      const res = await c.api('POST', '/sections', { title: 'x' }, { csrf })
      expect([res.statusCode, res.json()]).toEqual([403, { error: { code: 'csrf' } }])
    }
  })
  it('refuse une requête venue d’un autre site, même avec un jeton valable', async () => {
    const c = await ctx.admin()
    for (const headers of [{ origin: 'https://evil.test' }, { 'sec-fetch-site': 'cross-site' }] as Record<string, string>[]) expect((await c.api('POST', '/logout', undefined, { headers })).statusCode).toBe(403)
    expect(await status(c)).toBe(200)
  })
  it('protège aussi la connexion et l’envoi de fichiers', async () => {
    const v = ctx.visitor()
    await v.api('GET', '/session')
    expect((await v.api('POST', '/login', { username: 'chef', password: PASSWORD }, { csrf: null })).statusCode).toBe(403)
    const c = await ctx.admin()
    expect((await c.upload('/admin/api/files', 'a.txt', Buffer.from('bonjour'), {}, null)).statusCode).toBe(403)
  })
})

describe('droits', () => {
  // Every declared route is tried: a route added later without protection makes the test fail.
  const routes = () => ctx.routes.filter((r) => r.url.startsWith('/admin/api')).flatMap((r) => [r.method].flat().filter((m) => m !== 'HEAD' && m !== 'OPTIONS')
    .map((method) => ({ method: method as 'GET', url: r.url.replace(':id', '999999').replace('/admin/api', ''), config: (r.config ?? {}) as { access?: string } })))
  it('ferme toute l’API aux visiteurs, sauf la session et les connexions', async () => {
    expect(routes().length).toBeGreaterThan(60)
    const open = []
    for (const { method, url } of routes()) {
      const v = ctx.visitor()
      await v.api('GET', '/session')
      if ((await v.api(method, url, method === 'GET' ? undefined : {})).statusCode !== 401) open.push(`${method} ${url}`)
    }
    // Login answers 401 too: empty credentials are refused.
    // Google and Microsoft are not configured here: 404.
    expect(open.sort()).toEqual(['GET /session', 'POST /auth/:provider', 'POST /invitation'])
    expect(routes().filter((r) => r.config.access === 'public').map((r) => r.url).sort()).toEqual(['/auth/:provider', '/invitation', '/login', '/session'])
    expect((await ctx.visitor().get('/admin/seo/preview/1')).headers.location).toBe('/admin/login')
  })
  it('exige le jeton CSRF pour toute écriture', async () => {
    const c = await ctx.admin()
    for (const { method, url } of routes()) if (method !== 'GET') expect([method, url, (await c.api(method, url, {}, { csrf: null })).statusCode]).toEqual([method, url, 403])
  })
  it('réserve utilisateurs, publication, cache et journal aux administrateurs', async () => {
    const c = await ctx.user()
    const refused = []
    for (const { method, url, config } of routes()) if (config.access === 'admin') refused.push([method, url, (await c.api(method, url, method === 'GET' ? undefined : { role: 'admin' })).statusCode])
    expect(refused.filter(([, , code]) => code !== 403)).toEqual([])
    expect(new Set(refused.map(([, url]) => String(url).split('/')[1]))).toEqual(new Set(['users', 'publishing', 'cache', 'audit']))
  })
  it('garde toujours un administrateur', async () => {
    await ctx.db.run("DELETE FROM users WHERE username = 'ancien'")
    const c = await ctx.admin()
    const { id } = (await ctx.db.one("SELECT id FROM users WHERE username = 'chef'"))!
    expect((await c.api('DELETE', `/users/${id}`)).json()).toEqual({ error: { code: 'ownAccount' } })
    expect((await c.api('PUT', `/users/${id}`, { username: 'chef', role: 'user', password: '' })).json().errors).toEqual({ role: { code: 'lastAdmin' } })
    expect((await ctx.db.one('SELECT role FROM users WHERE id = $1', [id]))!.role).toBe('admin')
  })
})

describe('limitation des tentatives', () => {
  let strict: Ctx
  beforeAll(async () => { strict = await start({ login: 3 }) })
  afterAll(() => strict.close())
  it('bloque la force brute, sans bloquer les autres comptes', async () => {
    const codes = []
    for (let i = 0; i < 5; i++) codes.push((await strict.visitor().login('chef', 'mauvais')).statusCode)
    expect(codes).toEqual([401, 401, 401, 429, 429])
    expect((await strict.visitor().login('redac')).statusCode).toBe(200)
  })
})
