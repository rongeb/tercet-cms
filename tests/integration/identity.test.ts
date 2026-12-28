import { generateKeyPairSync } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { add, start, type Client, type Ctx } from './helpers.ts'
import { CLIENTS, fakeProviders } from './oidc.ts'

type Provider = 'google' | 'microsoft'
let ctx: Ctx
let fake: Awaited<ReturnType<typeof fakeProviders>>
let admin: Client
beforeAll(async () => { fake = await fakeProviders(); ctx = await start({}, { env: CLIENTS, issuers: fake.issuers }); admin = await ctx.admin() })
afterAll(async () => { await ctx.close(); await fake.close() })
let person = 0
const someone = () => { person++; fake.state.person = { sub: `sujet-${person}`, email: `p${person}@exemple.test` } }
beforeEach(() => { fake.state.forge = {}; someone() })

const account = async (role = 'user') => { const username = `compte-${++person}`; return { id: await add(ctx.db, 'users', { username, role }), username } }
const invite = async (id: number) => { const res = await admin.api('POST', `/users/${id}/invitation`, {}); expect(res.statusCode).toBe(200); return String(res.json().url).split('#')[1]! }
/** Start, stop at the provider, and return address. */
async function depart(c: Client, provider: Provider = 'google', token?: string) {
  await c.api('GET', '/session')
  const res = await c.api('POST', `/auth/${provider}`, token ? { token } : {})
  expect(res.statusCode).toBe(200)
  const back = new URL((await fetch(res.json().url, { redirect: 'manual' })).headers.get('location')!)
  return back.pathname + back.search
}
const enter = async (c: Client, provider?: Provider, token?: string) => (await c.get(await depart(c, provider, token))).headers.location
const who = async (c: Client) => (await c.api('GET', '/session')).json().user?.username
const problem = (code: string, page = 'login') => `/admin/${page}?problem=identity.${code}`

describe('connexion par Google ou Microsoft', () => {
  it.each<Provider>(['google', 'microsoft'])('lie le compte %s par le lien, puis suffit pour se connecter', async (provider) => {
    const { id, username } = await account()
    const token = await invite(id)
    const c = ctx.visitor()
    await c.api('GET', '/session')
    expect((await c.api('POST', '/invitation', { token })).json()).toEqual({ username })
    const before = c.cookie
    expect(await enter(c, provider, token)).toBe('/admin/')
    expect(await who(c)).toBe(username)
    expect(c.cookie).not.toBe(before)
    const again = ctx.visitor()
    expect(await enter(again, provider)).toBe('/admin/')
    expect(await who(again)).toBe(username)
    const { identities, invitation } = (await admin.api('GET', `/users/${id}/identities`)).json()
    expect(identities).toMatchObject([{ provider, label: fake.state.person.email }])
    expect(invitation).toBeNull()
  })
  it('n’ouvre rien sans invitation, même avec l’e-mail d’un compte lié', async () => {
    const { id } = await account()
    await enter(ctx.visitor(), 'google', await invite(id))
    fake.state.person = { ...fake.state.person, sub: 'imposteur' }
    const c = ctx.visitor()
    expect(await enter(c)).toBe(problem('unknown'))
    expect(await who(c)).toBeUndefined()
  })
  it('n’accepte un lien qu’une fois, avant son expiration, et seulement le dernier créé', async () => {
    const { id } = await account()
    const old = await invite(id)
    const token = await invite(id)
    const c = ctx.visitor()
    await c.api('GET', '/session')
    for (const bad of [old, 'x', '']) expect((await c.api('POST', '/invitation', { token: bad })).statusCode).toBe(410)
    expect((await c.api('POST', '/auth/google', { token: old })).statusCode).toBe(410)
    // Two people start with the same link: only one gets in.
    const [a, b] = [ctx.visitor(), ctx.visitor()]
    const first = await depart(a, 'google', token)
    someone()
    const second = await depart(b, 'google', token)
    const places = await Promise.all([a.get(first), b.get(second)])
    expect(places.map((r) => r.headers.location).sort()).toEqual(['/admin/', problem('invitation', 'invitation')])
    const late = await invite(id)
    await ctx.db.run("UPDATE user_invitations SET expires_at = now() - interval '1 second'")
    expect((await c.api('POST', '/invitation', { token: late })).statusCode).toBe(410)
    const revoked = await invite(id)
    await admin.api('DELETE', `/users/${id}/invitation`)
    expect((await c.api('POST', '/invitation', { token: revoked })).statusCode).toBe(410)
  })
  it('ne lie pas un même compte Google à deux utilisateurs, et garde alors le lien', async () => {
    const [one, two] = [await account(), await account()]
    await enter(ctx.visitor(), 'google', await invite(one.id))
    const token = await invite(two.id)
    expect(await enter(ctx.visitor(), 'google', token)).toBe(problem('taken', 'invitation'))
    someone()
    expect(await enter(ctx.visitor(), 'google', token)).toBe('/admin/')
  })
  it('ne garde pas le jeton du lien en clair', async () => {
    const { id } = await account()
    const token = await invite(id)
    await depart(ctx.visitor(), 'google', token)
    const stored = JSON.stringify([await ctx.db.rows('SELECT * FROM user_invitations'), await ctx.db.rows('SELECT data FROM sessions'), await ctx.db.rows('SELECT * FROM audit_log')])
    expect(stored).not.toContain(token)
  })
})

describe('attaques', () => {
  it('refuse un retour rejoué, sans départ, d’un autre navigateur ou au state modifié', async () => {
    const { id } = await account()
    await enter(ctx.visitor(), 'google', await invite(id))
    const c = ctx.visitor()
    const back = await depart(c)
    const calls = fake.state.tokenCalls
    // The attacker sends their return address to a victim.
    expect((await ctx.visitor().get(back)).headers.location).toBe(problem('expired'))
    expect(fake.state.tokenCalls).toBe(calls)
    expect((await c.get(back)).headers.location).toBe('/admin/')
    expect((await c.get(back)).headers.location).toBe(problem('expired'))
    const d = ctx.visitor()
    expect((await d.get((await depart(d)).replace(/state=[^&]+/, 'state=faux'))).headers.location).toBe(problem('failed'))
    const e = ctx.visitor()
    expect((await e.get((await depart(e)).replace('google', 'microsoft'))).headers.location).toBe(problem('expired'))
    const slow = ctx.visitor()
    const late = await depart(slow)
    await ctx.db.run(`UPDATE sessions SET data = jsonb_set(data, '{attempt,startedAt}', '1000') WHERE data ? 'attempt'`)
    expect((await slow.get(late)).headers.location).toBe(problem('expired'))
  })
  it('refuse un jeton d’identité falsifié', async () => {
    const { id } = await account()
    await enter(ctx.visitor(), 'google', await invite(id))
    const past = Math.floor(Date.now() / 1000) - 3600
    for (const forge of [{ aud: 'autre-site' }, { iss: 'https://evil.test' }, { nonce: 'faux' }, { exp: past, iat: past - 60 }, { sub: undefined }]) {
      fake.state.forge = forge
      expect([forge, await enter(ctx.visitor())]).toEqual([forge, problem('failed')])
    }
    fake.state.forge = {}
    const real = fake.state.key
    fake.state.key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    try { expect(await enter(ctx.visitor())).toBe(problem('failed')) } finally { fake.state.key = real }
    expect(await enter(ctx.visitor())).toBe('/admin/')
  })
  it('explique une annulation, sans consommer le lien', async () => {
    const { id } = await account()
    const token = await invite(id)
    const c = ctx.visitor()
    const state = new URLSearchParams((await depart(c, 'google', token)).split('?')[1]).get('state')
    expect((await c.get(`/admin/auth/google/callback?error=access_denied&state=${state}`)).headers.location).toBe(problem('cancelled', 'invitation'))
    expect(await enter(c, 'google', token)).toBe('/admin/')
  })
  it('ne crée jamais d’adresse de retour à partir de l’en-tête Host', async () => {
    const c = ctx.visitor()
    await c.api('GET', '/session')
    const { url } = (await c.api('POST', '/auth/google', {}, { headers: { host: 'evil.test' } })).json()
    const query = new URL(url).searchParams
    expect(query.get('redirect_uri')).toBe('http://localhost:3000/admin/auth/google/callback')
    expect([query.get('code_challenge_method'), query.get('response_type')]).toEqual(['S256', 'code'])
    expect(url).not.toContain('secret')
  })
})

describe('comptes', () => {
  it('peuvent être créés sans mot de passe, et n’acceptent alors aucun mot de passe', async () => {
    const res = await admin.api('POST', '/users', { username: 'sans-mdp', role: 'admin', password: '' })
    expect(res.statusCode).toBe(200)
    for (const password of ['', 'null', 'compte-inexistant']) expect((await ctx.visitor().login('sans-mdp', password)).json()).toEqual({ error: { code: 'credentials' } })
    const c = ctx.visitor()
    await enter(c, 'google', await invite(res.json().id))
    expect((await c.api('GET', '/session')).json()).toMatchObject({ user: { hasPassword: false, mustChangePassword: false }, providers: ['google', 'microsoft'] })
    const next = 'nouvelle phrase bien longue'
    expect((await c.api('PUT', '/account/password', { current: '', password: next, confirm: next })).statusCode).toBe(422)
    // A person cannot remove their own only way in.
    expect((await c.api('DELETE', `/users/${res.json().id}/identities/google`)).json()).toEqual({ error: { code: 'identity.last' } })
    expect(await who(c)).toBe('sans-mdp')
  })
  it('perdent aussitôt l’accès quand un administrateur les dissocie', async () => {
    const { id } = await account()
    const c = ctx.visitor()
    await enter(c, 'google', await invite(id))
    expect((await admin.api('DELETE', `/users/${id}/identities/google`)).statusCode).toBe(200)
    expect(await who(c)).toBeUndefined()
    expect(await enter(ctx.visitor())).toBe(problem('unknown'))
    expect((await admin.api('DELETE', `/users/${id}/identities/google`)).statusCode).toBe(404)
  })
  it('gardent leur mot de passe provisoire à changer, sauf en entrant par Google', async () => {
    const res = await admin.api('POST', '/users', { username: 'provisoire2', role: 'user', password: 'une phrase provisoire longue' })
    const c = ctx.visitor()
    await enter(c, 'google', await invite(res.json().id))
    expect((await c.api('GET', '/dashboard')).statusCode).toBe(200)
    expect((await ctx.visitor().login('provisoire2', 'une phrase provisoire longue')).json().user.mustChangePassword).toBe(true)
  })
  it('sont inscrits au journal', async () => {
    const rows = await ctx.db.rows('SELECT DISTINCT action FROM audit_log')
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(['invited', 'invitationRevoked', 'identityLinked', 'identityRemoved', 'login', 'loginRefused']))
  })
})

describe('sans configuration', () => {
  let plain: Ctx
  beforeAll(async () => { plain = await start() })
  afterAll(() => plain.close())
  it('la fonction n’existe pas', async () => {
    const c = await plain.admin()
    expect((await c.api('GET', '/session')).json().providers).toEqual([])
    const id = (await plain.db.one("SELECT id FROM users WHERE username = 'redac'"))!.id
    const codes = [await c.api('POST', '/auth/google', {}), await c.api('POST', '/invitation', { token: 'x' }), await c.api('POST', `/users/${id}/invitation`, {}), await c.api('GET', `/users/${id}/identities`)].map((r) => r.statusCode)
    expect(codes).toEqual([404, 404, 404, 404])
    expect((await plain.visitor().get('/admin/auth/google/callback?code=x&state=y')).headers.location).toBe(problem('expired'))
    expect((await c.api('POST', '/users', { username: 'vide', role: 'user', password: '' })).statusCode).toBe(422)
  })
  it('les tentatives sont limitées', async () => {
    const strict = await start({ login: 1 }, { env: CLIENTS, issuers: fake.issuers })
    try {
      const codes = []
      for (let i = 0; i < 8; i++) { const c = strict.visitor(); await c.api('GET', '/session'); codes.push((await c.api('POST', '/invitation', { token: `essai-${i}` })).statusCode) }
      expect(codes).toEqual([410, 410, 410, 410, 410, 410, 429, 429])
    } finally { await strict.close() }
  })
  it('un fournisseur injoignable donne un message clair, puis fonctionne à son retour', async () => {
    const down = await start({}, { env: CLIENTS, issuers: { google: 'http://localhost:9/google', microsoft: fake.issuers.microsoft } })
    try {
      const c = down.visitor()
      await c.api('GET', '/session')
      const res = await c.api('POST', '/auth/google', {})
      expect([res.statusCode, res.json()]).toEqual([502, { error: { code: 'identity.unavailable' } }])
      expect((await c.api('POST', '/auth/microsoft', {})).statusCode).toBe(200)
    } finally { await down.close() }
  })
})
