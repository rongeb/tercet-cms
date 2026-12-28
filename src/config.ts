import { resolve } from 'node:path'
import { Type, type Static, type TSchema } from 'typebox'
import { ROOT } from './root.ts'
import { checkAll, oneOf, rule, type Values } from './validation.ts'

export { ROOT }

export const LOCALES = ['en', 'fr'] as const
export type Locale = typeof LOCALES[number]

// A variable left empty ("PORT=") takes its default value.
const env = <S extends TSchema, T = Static<S>>(schema: S, { by = '', then, test, error }: { by?: string | number; then?: (value: Static<S>) => T; test?: (value: T) => boolean; error?: string } = {}) =>
  rule<S, T>(schema, {
    clean: (raw) => { const v = String(raw ?? '').trim() || by; return typeof by === 'number' ? Number(v) : v },
    error: ({ message }) => error ?? message, ...(then ? { then } : {}), ...(test ? { test } : {}),
  })
const list = env(Type.String(), { then: (v) => v.split(',').map((s) => s.trim()).filter(Boolean) })
const optional = env(Type.String(), { then: (v) => v || undefined })

const flag = env(oneOf(['true', 'false']), { by: 'false', then: (v) => v === 'true', error: 'true ou false attendu' })

const variables = {
  NODE_ENV: env(oneOf(['development', 'test', 'production']), { by: 'production' }),
  HOST: env(Type.String(), { by: '127.0.0.1' }),
  PORT: env(Type.Integer({ minimum: 0, maximum: 65_535 }), { by: 3000 }),
  PUBLIC_URL: env(Type.String(), { then: (v) => v.replace(/\/+$/, ''), test: (v) => URL.canParse(v) && /^https?:\/\//.test(v), error: 'adresse http:// ou https:// attendue' }),
  DATABASE_URL: env(Type.String({ minLength: 1 })),
  SESSION_SECRET: env(Type.String({ minLength: 32 }), { error: 'SESSION_SECRET doit contenir au moins 32 caractères' }),
  TRUST_PROXY: list,
  SMTP_URL: optional,
  MAIL_FROM: optional,
  MAIL_TO: optional,
  CSP_IMG_HOSTS: list,
  /** Back-office language for the login page and for accounts that have not chosen their own. */
  ADMIN_LOCALE: env(oneOf(LOCALES), { by: 'en' }),
  PAGE_CACHE: env(oneOf(['on', 'off', ''])),
  AI_API_KEY: optional,
  AI_MODEL: env(Type.String(), { by: 'claude-opus-5-6' }),
  AI_MONTHLY_LIMIT: env(Type.Integer({ minimum: 0 }), { by: 200 }),
  /** Back-office sign-in with Google or Microsoft: off by default. When enabled, it requires the client ID and secret. */
  GOOGLE_LOGIN_ENABLED: flag,
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  MICROSOFT_LOGIN_ENABLED: flag,
  MICROSOFT_CLIENT_ID: optional,
  MICROSOFT_CLIENT_SECRET: optional,
  MICROSOFT_TENANT: env(Type.String({ pattern: '^[A-Za-z0-9.-]+$' }), { by: 'common', error: 'common, organizations, consumers, ou identifiant du locataire' }),
  /** Empty: the "cache" folder of STORAGE_DIR. */
  CACHE_DIR: env(Type.String()),
  STORAGE_DIR: env(Type.String(), { by: resolve(ROOT, 'storage') }),
}

export type Config = Omit<Values<typeof variables>, 'PAGE_CACHE'> & { secure: boolean; pageCache: boolean }

export function loadConfig(source: Record<string, string | undefined> = process.env): Config {
  const parsed = checkAll(variables, source)
  if (!parsed.ok) {
    // Values are never displayed: they may contain secrets.
    throw new Error(`Configuration invalide :\n${Object.entries(parsed.errors).map(([name, text]) => `- ${name} : ${text}`).join('\n')}`)
  }
  const { PAGE_CACHE, ...config } = parsed.values
  const secure = config.PUBLIC_URL.startsWith('https://')
  if (config.NODE_ENV === 'production' && !secure) {
    throw new Error('Configuration invalide :\n- PUBLIC_URL doit être en https:// en production')
  }
  for (const name of ['GOOGLE', 'MICROSOFT'] as const) {
    if (config[`${name}_LOGIN_ENABLED`] && !(config[`${name}_CLIENT_ID`] && config[`${name}_CLIENT_SECRET`])) throw new Error(`Configuration invalide :\n- ${name}_LOGIN_ENABLED=true exige ${name}_CLIENT_ID et ${name}_CLIENT_SECRET`)
  }
  return { ...config, CACHE_DIR: config.CACHE_DIR || resolve(config.STORAGE_DIR, 'cache'), secure, pageCache: PAGE_CACHE ? PAGE_CACHE === 'on' : config.NODE_ENV === 'production' }
}
