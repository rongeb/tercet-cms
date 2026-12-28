import { beforeEach, expect, it, vi } from 'vitest'
import { ApiError, api, onSignedOut } from '../../admin/src/api.ts'

const calls: { url: string; method: string; csrf: string | null }[] = []
let answers: [number, unknown][] = []
beforeEach(() => {
  calls.length = 0
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method!, csrf: new Headers(init.headers).get('x-csrf-token') })
    const [status, body] = answers.shift()!
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  })
})
const csrfRefused: [number, unknown] = [403, { error: { code: 'csrf' } }]
const session = (csrf: string): [number, unknown] => [200, { user: null, csrf, defaultLocale: 'en' }]

it('renouvelle un jeton périmé et rejoue la demande une seule fois', async () => {
  answers = [csrfRefused, session('neuf'), [200, { ok: true }]]
  expect(await api.post('/pages', {})).toEqual({ ok: true })
  expect(calls.map((c) => [c.method, c.url, c.csrf])).toEqual([['POST', '/admin/api/pages', ''], ['GET', '/admin/api/session', null], ['POST', '/admin/api/pages', 'neuf']])
  answers = [csrfRefused, session('autre'), csrfRefused]
  await expect(api.post('/pages', {})).rejects.toMatchObject({ status: 403 })
})
it('prévient quand la session est finie, pas quand le mot de passe est faux', async () => {
  const signedOut = vi.fn()
  onSignedOut(signedOut)
  answers = [[401, { error: { code: 'credentials' } }], [401, { error: { code: 'unauthenticated' } }]]
  await expect(api.post('/login', {})).rejects.toBeInstanceOf(ApiError)
  expect(signedOut).not.toHaveBeenCalled()
  await expect(api.get('/pages')).rejects.toBeInstanceOf(ApiError)
  expect(signedOut).toHaveBeenCalledOnce()
})
it('traduit une panne du réseau en message', async () => {
  vi.stubGlobal('fetch', async () => { throw new TypeError('échec') })
  await expect(api.get('/pages')).rejects.toMatchObject({ general: { code: 'network' } })
})
