import { resolve } from 'node:path'
import compress from '@fastify/compress'
import cookie from '@fastify/cookie'
import csrf from '@fastify/csrf-protection'
import formbody from '@fastify/formbody'
import helmet from '@fastify/helmet'
import postgres from '@fastify/postgres'
import rateLimit from '@fastify/rate-limit'
import session from '@fastify/session'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest, type preHandlerAsyncHookHandler, type RouteOptions } from 'fastify'
import type { Liquid } from 'liquidjs'
import type { SeoAssistant } from './ai/assistant.ts'
import { claudeAssistant } from './ai/claude.ts'
import { PageCache } from './cache.ts'
import { ROOT, type Config, type Locale } from './config.ts'
import { fromPool, poolOptions, type Db, type Row } from './db.ts'
import { createMailer, type Mailer } from './mailer.ts'
import { msg, parseMessage, siteText } from './messages.ts'
import { FRAME_SOURCES } from './security/html.ts'
import { identityProviders, type Attempt, type IdentityProviders, type ProviderKey } from './security/identity.ts'
import { IDLE_MS, PgSessionStore } from './security/session-store.ts'
import { filesDir, isImage } from './security/uploads.ts'
import { createEngine } from './view.ts'
import { adminApi } from './routes/admin/index.ts'
import { adminAssets, adminShell } from './routes/admin/shell.ts'
import { apiRoutes } from './routes/api.ts'
import { discoveryRoutes } from './routes/discovery.ts'
import { siteRoutes } from './routes/site.ts'
import { spaceRoutes } from './routes/space.ts'

export interface User { id: number; username: string; role: 'user' | 'admin'; locale: Locale | null; must_change_password: boolean; has_password: boolean }
export interface Member extends Row { id: number; space_id: number; email: string }
export type Flash = { kind: 'success' | 'danger' | 'info'; text: string }

declare module 'fastify' {
  interface FastifyInstance {
    config: Config
    db: Db
    mail: Mailer
    liquid: Liquid
    pageCache: PageCache
    /** Absent without AI_API_KEY: AI assistance then appears nowhere. */
    assistant: SeoAssistant | null
    /** Empty when neither Google nor Microsoft is enabled: this sign-in then appears nowhere. */
    identity: IdentityProviders
    limits: { /** Per minute and per IP address, static files excluded. */ requests: number; login: number; formMinAgeMs: number }
    limit(options: { max: number; timeWindow: string; key?: (request: FastifyRequest) => string }): preHandlerAsyncHookHandler
  }
  interface FastifyRequest { user: User | null; member: Member | null }
  interface FastifyReply {
    html(template: string, data?: Row, status?: number): Promise<FastifyReply>
    flash(kind: Flash['kind'], text: string): FastifyReply
  }
  interface Session { attempt?: (Attempt & { invitation?: string }) | undefined; /** Opened through Google or Microsoft. */ external?: boolean; userId?: number; memberId?: number; startedAt?: number; flash?: Flash | undefined; _csrf?: string }
}

export interface AppOptions { config: Config; mail?: Mailer; limits?: Partial<FastifyInstance['limits']>; assistant?: SeoAssistant; /** Local sign-in providers, for tests. */ issuers?: Record<ProviderKey, string>; /** Receives every declared route; used by the access rights tests. */ onRoute?: (route: RouteOptions) => void; logger?: boolean }

/** Message meant for the user (a code from messages.ts, or text for the public site), with its HTTP status code. */
export class HttpError extends Error {
  readonly statusCode: number
  constructor(statusCode: number, message: string) { super(message); this.statusCode = statusCode }
}
export const notFound = () => new HttpError(404, msg('notFound'))

const MAX_DEPTH = 20
/** Also true for extremely nested data, which no form ever sends. */
function hasNul(value: unknown, depth = 0): boolean {
  if (typeof value === 'string') return value.includes('\0')
  if (typeof value !== 'object' || value === null) return false
  return depth >= MAX_DEPTH || Object.entries(value).some(([key, item]) => key.includes('\0') || hasNul(item, depth + 1))
}

const isAdminApi = (request: FastifyRequest) => request.url.startsWith('/admin/api/')
const wantsJson = (request: FastifyRequest) => request.url.startsWith('/api/') || (request.headers.accept ?? '').startsWith('application/json')

export async function buildApp({ config, mail, limits, assistant, issuers, onRoute, logger = true }: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: logger && {
      redact: ['req.headers.cookie', 'req.headers.authorization'],
      // The reset token and the space token travel in the URL: the query string is not logged.
      serializers: { req: (req: FastifyRequest) => ({ method: req.method, url: req.url.split('?')[0], ip: req.ip }) },
    },
    trustProxy: config.TRUST_PROXY.length ? config.TRUST_PROXY : false,
    bodyLimit: 1024 * 1024,
    requestTimeout: 30_000,
    ajv: { customOptions: { allowUnionTypes: true } },
  })
  if (onRoute) app.addHook('onRoute', onRoute)
  app.decorate('config', config)
  // Registered first, hence closed last: the other shutdown steps can still write to the database.
  await app.register(postgres, poolOptions(config.DATABASE_URL))
  const db = fromPool(app.pg.pool, config.DATABASE_URL)
  app.decorate('db', db)
  app.decorate('mail', mail ?? createMailer(config))
  app.decorate('liquid', createEngine(config.NODE_ENV === 'production'))
  app.decorate('limits', { requests: 600, login: 5, formMinAgeMs: 2_000, ...limits })
  const pageCache = new PageCache({ enabled: config.pageCache, dir: config.CACHE_DIR, onError: (error) => app.log.warn({ err: error }, 'page cache: the affected pages are recomputed') })
  app.decorate('pageCache', pageCache)
  if (config.pageCache) {
    await pageCache.open()
    const stop = db.listen('site_changed', { notify: () => pageCache.flush(), state: (connected) => {
      pageCache.setConnected(connected)
      if (!connected) app.log.warn('PostgreSQL notifications interrupted: the page cache is suspended')
    } })
    app.addHook('onClose', async () => { await stop(); await pageCache.close() })
  }
  app.decorate('assistant', assistant ?? (config.AI_API_KEY ? claudeAssistant({ apiKey: config.AI_API_KEY, model: config.AI_MODEL }) : null))
  app.decorate('identity', identityProviders(config, issuers))
  app.decorateRequest('user', null)
  app.decorateRequest('member', null)
  app.decorateReply('flash', function (kind, text) {
    this.request.session.flash = { kind, text }
    return this
  })
  app.decorateReply('html', async function (template, data = {}, status = 200) {
    const { request } = this
    const session = request.session as FastifyRequest['session'] | undefined
    const flash = session?.flash
    if (flash) session.flash = undefined
    const signedIn = request.user || request.member || data.needsCsrf
    const body = await app.liquid.renderFile(template, {
      ...data, flash, user: request.user, member: request.member, path: request.url.split('?')[0],
      csrf: signedIn ? this.generateCsrf() : '',
    })
    // A personal page must not stay in any shared cache or in the browser history.
    if (signedIn) this.header('cache-control', 'no-store')
    return this.status(status).type('text/html; charset=utf-8').send(body)
  })

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        scriptSrcAttr: ["'none'"],
        // The contents and the editor use style attributes; no inline script is allowed.
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://tile.openstreetmap.org', ...config.CSP_IMG_HOSTS],
        fontSrc: ["'self'"], connectSrc: ["'self'"], mediaSrc: ["'self'"],
        frameSrc: ["'self'", ...FRAME_SOURCES],
        objectSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"], frameAncestors: ["'none'"],
        ...(config.secure ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    strictTransportSecurity: config.secure ? { maxAge: 31_536_000, includeSubDomains: false } : false,
    // OpenStreetMap requires a referring origin; no full address is ever sent to a third party.
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    xFrameOptions: { action: 'deny' },
  })
  app.addHook('onSend', async (_request, reply) => {
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()')
  })
  // A page loads many static files: counting them would block an office sharing one IP address.
  await app.register(rateLimit, { max: app.limits.requests, timeWindow: '1 minute', allowList: (request) => /^\/(assets|admin-assets|vendor|filesbank)\//.test(request.url) })
  // app.rateLimit() only runs once per request: after the global limit, it would be silently ignored.
  app.decorate('limit', ({ max, timeWindow, key = (request) => request.ip }) => {
    const check = app.createRateLimit({ max, timeWindow, keyGenerator: key })
    return async (request, reply) => {
      const result = await check(request)
      if (result.isAllowed || !result.isExceeded) return
      reply.header('retry-after', result.ttlInSeconds)
      throw new HttpError(429, msg('tooManyRequests'))
    }
  })
  await app.register(formbody)

  // First CSRF barrier, valid for every form: a write must come from the site itself.
  const origin = new URL(config.PUBLIC_URL).origin
  app.addHook('onRequest', async (request) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return
    const site = request.headers['sec-fetch-site']
    if (request.headers.origin ? request.headers.origin !== origin : site !== undefined && site !== 'same-origin') {
      throw new HttpError(403, msg('crossSite'))
    }
  })

  // PostgreSQL cannot store this character, which no normal input contains.
  app.addHook('preValidation', async (request) => {
    if ([request.params, request.query, request.body].some((part) => hasNul(part))) throw new HttpError(400, msg('request'))
  })

  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, request, reply) => {
    const status = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500
    if (status >= 500) request.log.error({ err: error }, 'internal error')
    const message = error instanceof HttpError ? error.message
      : msg(status === 429 ? 'tooManyRequests' : status === 403 ? 'csrf' : status === 413 ? 'tooLarge' : status >= 500 ? 'server' : 'request')
    reply.status(status)
    if (isAdminApi(request)) return reply.send({ error: parseMessage(message) })
    if (wantsJson(request)) return reply.send({ error: siteText(message) })
    // A visitor looks for a page; the back office and the API speak of an item.
    const shown = message === msg('notFound') ? 'This page does not exist' : siteText(message)
    return app.liquid.renderFile('error', { head: { title: 'Error', robots: 'noindex' }, status, message: shown }).then((body) => reply.type('text/html; charset=utf-8').send(body))
  })
  app.setNotFoundHandler({ preHandler: app.limit({ max: 60, timeWindow: '1 minute' }) }, () => { throw notFound() })

  // --- Static files: outside the scope of sessions ---
  // Gives reply.sendFile to the whole application, without publishing anything.
  await app.register(fastifyStatic, { root: resolve(config.STORAGE_DIR), serve: false })
  const modules = resolve(ROOT, 'node_modules')
  const assets: [string, string][] = [
    ['/assets/', resolve(ROOT, 'public/assets')],
    ['/vendor/bootstrap/', resolve(modules, 'bootstrap/dist')],
    ['/vendor/leaflet/', resolve(modules, 'leaflet/dist')],
  ]
  // The extranet and the back-office API are left out: compressing a page that contains a secret token helps to guess it (BREACH).
  await app.register(async (open) => {
    await open.register(compress, { encodings: ['br', 'gzip'], globalDecompression: false })
    for (const [prefix, root] of assets) await open.register(fastifyStatic, { root, prefix, index: false, decorateReply: false, maxAge: config.secure ? '7d' : 0 })
    await open.register(adminAssets)
    await open.register(discoveryRoutes)
    // /:slug only catches addresses that are not taken. No session: no cookie for visitors.
    await open.register(siteRoutes)
  })
  await app.register(fastifyStatic, {
    root: filesDir(config.STORAGE_DIR), prefix: '/filesbank/', index: false, decorateReply: false, dotfiles: 'deny', maxAge: '1d',
    setHeaders(res, path) {
      // An uploaded file can never run code on the site's domain, not even an old imported SVG.
      res.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
      const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
      if (!isImage(ext) && !['svg', 'pdf', 'mp4', 'webm', 'ogv', 'ogg', 'mp3', 'wav'].includes(ext)) {
        res.header('content-disposition', 'attachment')
      }
    },
  })

  app.get('/health', { logLevel: 'silent' }, async () => { await db.one('SELECT 1'); return { status: 'ok' } })

  // --- Pages with a session ---
  const store = new PgSessionStore(db)
  await app.register(async (scope) => {
    await scope.register(cookie)
    await scope.register(session, {
      secret: config.SESSION_SECRET,
      cookieName: config.secure ? '__Host-tercet' : 'tercet',
      cookie: { httpOnly: true, secure: config.secure, sameSite: 'lax', path: '/', maxAge: IDLE_MS },
      saveUninitialized: false,
      rolling: true,
      store: store as never,
    })
    await scope.register(csrf, {
      sessionPlugin: '@fastify/session',
      getToken: (request) => {
        const field = (request.body as Row | undefined)?._csrf
        return typeof field === 'object' ? field?.value : field ?? request.headers['x-csrf-token']
      },
    })
    // Rights are read again on every request: a deleted or demoted account loses its access at once.
    scope.addHook('onRequest', async (request) => {
      const { userId, memberId } = request.session
      if (userId) request.user = await db.one<User>('SELECT id, username, role, locale, must_change_password, password_hash IS NOT NULL AS has_password FROM users WHERE id = $1', [userId]) ?? null
      // A temporary password does not block someone who signed in without it.
      if (request.user && request.session.external) request.user.must_change_password = false
      if (memberId) request.member = await db.one<Member>('SELECT * FROM members WHERE id = $1 AND validated', [memberId]) ?? null
      if (request.member) delete request.member.password_hash
    })
    await scope.register(adminApi, { prefix: '/admin/api' })
    await scope.register(adminShell, { prefix: '/admin' })
    await scope.register(spaceRoutes, { prefix: '/portal' })
    await scope.register(apiRoutes, { prefix: '/api' })
  })

  const timer = setInterval(() => {
    Promise.all([store.purge(), db.run('DELETE FROM password_resets WHERE expires_at < now()'),
      ...(app.identity.size ? [db.run('DELETE FROM user_invitations WHERE expires_at < now()')] : [])])
      .catch((error) => app.log.error({ err: error }, 'failed to purge expired data'))
  }, 15 * 60_000)
  timer.unref()
  app.addHook('onClose', async () => { clearInterval(timer) })
  return app
}

/** Opens a brand new session; the previous cookie identifier becomes unusable (session fixation). */
export async function signIn(request: FastifyRequest, identity: { userId?: number; memberId?: number; external?: boolean }) {
  await request.session.regenerate()
  Object.assign(request.session, identity, { startedAt: Date.now() })
}

export async function signOut(request: FastifyRequest, reply: FastifyReply) {
  await request.session.destroy()
  const { secure } = request.server.config
  reply.clearCookie(secure ? '__Host-tercet' : 'tercet', { path: '/', secure, httpOnly: true, sameSite: 'lax' })
}

export const audit = (request: FastifyRequest, action: string, target = '', username = request.user?.username ?? '') =>
  request.server.db.run('INSERT INTO audit_log (username, action, target, ip) VALUES ($1, $2, $3, $4)',
    [username.slice(0, 128), action, target.slice(0, 200), request.ip])
