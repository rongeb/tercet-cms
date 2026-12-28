import * as oidc from 'openid-client'
import type { Config } from '../config.ts'

export type ProviderKey = 'google' | 'microsoft'
/** Kept in the session between the departure to the provider and the return. */
export interface Attempt { provider: ProviderKey; state: string; nonce: string; verifier: string; startedAt: number }
/** `subject` never changes for a given provider. `label` (the e-mail) may change: it is for display, never for recognising an account. */
export interface Identity { issuer: string; subject: string; label: string }
export interface IdentityProvider {
  start(): Promise<{ url: string; attempt: Attempt }>
  /** `search`: parameters added by the provider to the return address. */
  finish(search: string, attempt: Attempt): Promise<Identity>
}
export type IdentityProviders = Map<ProviderKey, IdentityProvider>

const ATTEMPT_MS = 10 * 60_000
const TIMEOUT_S = 10
export const isFresh = (attempt: Attempt, now = Date.now()) => now - attempt.startedAt < ATTEMPT_MS
export const isCancelled = (error: unknown) => error instanceof oidc.AuthorizationResponseError && error.error === 'access_denied'

interface Client { key: ProviderKey; issuer: string; id: string; secret: string }

/** OpenID Connect: authorization code, PKCE, state and nonce. The token received is verified (signature, issuer, audience, lifetime), read, then forgotten. */
function provider({ key, issuer, id, secret }: Client, publicUrl: string, local: boolean): IdentityProvider {
  const redirectUri = `${publicUrl}/admin/auth/${key}/callback`
  let found: Promise<oidc.Configuration> | undefined
  const configuration = () => {
    found ??= oidc.discovery(new URL(issuer), id, secret, oidc.ClientSecretPost(secret), {
      timeout: TIMEOUT_S, execute: [oidc.enableNonRepudiationChecks, ...(local ? [oidc.allowInsecureRequests] : [])],
    }).catch((error) => { found = undefined; throw error })
    return found
  }
  return {
    async start() {
      const config = await configuration()
      const attempt = { provider: key, state: oidc.randomState(), nonce: oidc.randomNonce(), verifier: oidc.randomPKCECodeVerifier(), startedAt: Date.now() }
      const url = oidc.buildAuthorizationUrl(config, {
        redirect_uri: redirectUri, scope: 'openid email profile', state: attempt.state, nonce: attempt.nonce, prompt: 'select_account',
        code_challenge: await oidc.calculatePKCECodeChallenge(attempt.verifier), code_challenge_method: 'S256',
      })
      return { url: url.href, attempt }
    },
    async finish(search, attempt) {
      // Address built on PUBLIC_URL, never on the request's Host header.
      const tokens = await oidc.authorizationCodeGrant(await configuration(), new URL(`${redirectUri}${search}`),
        { expectedState: attempt.state, expectedNonce: attempt.nonce, pkceCodeVerifier: attempt.verifier, idTokenExpected: true })
      const claims = tokens.claims()!
      const label = [claims.email, claims.preferred_username, claims.name].find((v) => typeof v === 'string' && v) as string | undefined
      return { issuer: claims.iss, subject: claims.sub, label: (label ?? '').slice(0, 254) }
    },
  }
}

/** Providers enabled in .env; none by default. `issuers` replaces them with a local server in tests. */
export function identityProviders(config: Config, issuers?: Record<ProviderKey, string>): IdentityProviders {
  // loadConfig guarantees the client ID and secret of an enabled provider.
  const clients: (Client & { enabled: boolean })[] = [
    { enabled: config.GOOGLE_LOGIN_ENABLED, key: 'google', issuer: 'https://accounts.google.com', id: config.GOOGLE_CLIENT_ID!, secret: config.GOOGLE_CLIENT_SECRET! },
    { enabled: config.MICROSOFT_LOGIN_ENABLED, key: 'microsoft', issuer: `https://login.microsoftonline.com/${config.MICROSOFT_TENANT}/v2.0`, id: config.MICROSOFT_CLIENT_ID!, secret: config.MICROSOFT_CLIENT_SECRET! },
  ]
  return new Map(clients.filter((c) => c.enabled).map(({ enabled: _, ...c }) => [c.key, provider({ ...c, issuer: issuers?.[c.key] ?? c.issuer }, config.PUBLIC_URL, !!issuers)]))
}
