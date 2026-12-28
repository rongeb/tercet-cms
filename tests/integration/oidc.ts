// Fake Google and fake Microsoft, on this machine: no test goes out to the Internet.
import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export const CLIENTS = { GOOGLE_LOGIN_ENABLED: 'true', GOOGLE_CLIENT_ID: 'id-google', GOOGLE_CLIENT_SECRET: 'secret-google', MICROSOFT_LOGIN_ENABLED: 'true', MICROSOFT_CLIENT_ID: 'id-microsoft', MICROSOFT_CLIENT_SECRET: 'secret-microsoft' }
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

export async function fakeProviders() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const codes = new Map<string, Record<string, string>>()
  /** `person`: who signs in. `forge`: alters the identity token. `key`: signing key. */
  const state = { person: { sub: 'personne-1', email: 'ana@exemple.test' }, forge: {} as Record<string, unknown>, key: privateKey as KeyObject, tokenCalls: 0 }
  let base = ''
  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, base)
    const [, name, action] = url.pathname.split('/')
    const issuer = `${base}/${name}`
    const json = (body: unknown, status = 200) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    if (action === '.well-known') return json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys`, response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'] })
    if (action === 'keys') return json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k', alg: 'RS256', use: 'sig' }] })
    if (action === 'authorize') {
      const code = randomUUID()
      const query = Object.fromEntries(url.searchParams)
      codes.set(code, query)
      const back = new URL(query.redirect_uri!)
      back.search = new URLSearchParams({ code, state: query.state! }).toString()
      return response.writeHead(302, { location: back.href }).end()
    }
    let text = ''
    for await (const chunk of request) text += chunk
    state.tokenCalls++
    const body = Object.fromEntries(new URLSearchParams(text))
    const asked = codes.get(body.code!)
    codes.delete(body.code!)
    const challenge = createHash('sha256').update(body.code_verifier ?? '').digest('base64url')
    if (!asked || asked.code_challenge !== challenge || asked.code_challenge_method !== 'S256' || asked.redirect_uri !== body.redirect_uri || body.client_secret !== `secret-${name}`) return json({ error: 'invalid_grant' }, 400)
    const now = Math.floor(Date.now() / 1000)
    const signed = `${encode({ alg: 'RS256', kid: 'k' })}.${encode({ iss: issuer, aud: `id-${name}`, iat: now, exp: now + 300, nonce: asked.nonce, ...state.person, ...state.forge })}`
    return json({ access_token: 'a', token_type: 'Bearer', expires_in: 300, id_token: `${signed}.${sign('sha256', Buffer.from(signed), state.key).toString('base64url')}` })
  })
  await new Promise<void>((done) => server.listen(0, 'localhost', done))
  base = `http://localhost:${(server.address() as AddressInfo).port}`
  return { state, issuers: { google: `${base}/google`, microsoft: `${base}/microsoft` }, close: () => new Promise((done) => { server.closeAllConnections(); server.close(done) }) }
}
