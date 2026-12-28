import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { InjectOptions } from 'fastify'
import { addPage, start, type Client, type Ctx } from './helpers.ts'

let ctx: Ctx
let admin: Client
beforeAll(async () => {
  ctx = await start()
  await addPage(ctx.db, { slug: 'index', contact_form: true })
  admin = await ctx.admin()
})
afterAll(() => ctx.close())

const trap = { toString: 1 }
const json = (method: 'POST' | 'PUT', url: string, payload?: unknown): InjectOptions => ({ method, url, ...(payload === undefined ? {} : { payload: payload as object }) })
const cases: [string, InjectOptions, number][] = [
  ['nul dans une adresse', { url: '/a%00b' }, 400],
  ['nul dans une recherche', { url: '/recherche?q=%00a' }, 400],
  ['nul dans le lien d’un espace', { url: '/espace/?myspace=%00' }, 400],
  ['paramètre répété', { url: '/recherche?q=a&q=b' }, 400],
  ['objet cherché', json('POST', '/api/search', { search: trap }), 400],
  ['nul cherché', json('POST', '/api/search', { search: '\0a' }), 400],
  ['connexion avec un nul', json('POST', '/admin/api/login', { username: 'a\0', password: 'x' }), 400],
  ['connexion avec un objet', json('POST', '/admin/api/login', { username: trap, password: 'x' }), 400],
  ['connexion avec une liste', json('POST', '/admin/api/login', [1]), 400],
  ['connexion sans corps', json('POST', '/admin/api/login'), 400],
  ['connexion à l’espace sans corps', json('POST', '/espace/connexion'), 400],
  ['mot de passe oublié sans corps', json('POST', '/espace/mot-de-passe-oublie'), 400],
  ['nouveau mot de passe sans corps', json('POST', '/espace/nouveau-mot-de-passe'), 400],
  ['inscription sans corps', json('POST', '/espace/inscription'), 400],
  ['message avec un objet', json('POST', '/index/contact', { name: trap }), 400],
  ['message sans corps', json('POST', '/index/contact'), 400],
  ['objets imbriqués à l’extrême', { method: 'POST', url: '/api/search', headers: { 'content-type': 'application/json' }, payload: `{"search":"a","x":${'['.repeat(200_000)}${']'.repeat(200_000)}}` }, 400],
]
describe('requête mal formée', () => {
  it.each(cases)('%s : refusée sans erreur interne', async (_name, request, expected) => {
    const res = await ctx.app.inject({ method: 'GET', ...request } as InjectOptions)
    expect(res.statusCode).toBe(expected)
    expect(res.body).not.toMatch(/must |schema|querystring/)
  })
  it.each<[string, 'POST' | 'PUT', string, unknown]>([
    ['objet dans un titre', 'POST', '/pages', { title: trap }],
    ['nul dans un titre', 'POST', '/pages', { title: 'a\0b' }],
    ['corps vide', 'POST', '/pages', undefined],
    ['mot de passe objet', 'PUT', '/account/password', { current: trap }],
    ['libellé objet', 'PUT', '/files/1', { label: trap }],
    ['disposition sans liste', 'PUT', '/arrangement/1', { sections: 'x' }],
    ['question objet', 'PUT', '/seo/pages/1', { faq: [{ question: trap }] }],
    ['réglage objet', 'PUT', '/seo/settings', { site_name: trap }],
  ])('%s, une fois connecté : refusé sans erreur interne', async (_name, method, url, body) => {
    const res = await admin.api(method, url, body as object)
    expect([res.statusCode, res.json()]).toEqual([400, { error: { code: 'request' } }])
  })
  it('garde les réponses utiles', async () => {
    expect((await ctx.app.inject('/index?utm_source=a&utm_source=b')).statusCode).toBe(200)
    expect((await admin.api('POST', '/pages', { title: '', position: '2' })).statusCode).toBe(422)
    expect((await ctx.visitor().post('/index/contact', { name: '' })).statusCode).toBe(422)
  })
})
