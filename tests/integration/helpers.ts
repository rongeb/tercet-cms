import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance, InjectOptions, RouteOptions } from 'fastify'
import { inject } from 'vitest'
import type { SeoAssistant } from '../../src/ai/assistant.ts'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { initDatabase } from '../../src/database.ts'
import { connect, type Db, type Row } from '../../src/db.ts'
import { publishPages } from '../../src/domain/publishing.ts'
import type { Mail } from '../../src/mailer.ts'
import { hashPassword } from '../../src/security/password.ts'

export const PASSWORD = 'cheval agrafe correct pile'
export const ORIGIN = 'http://localhost:3000'

export async function freshDb(): Promise<{ db: Db; url: string; drop: () => Promise<void> }> {
  const root = connect(inject('postgres'))
  const name = `t_${randomBytes(6).toString('hex')}`
  await root.run(`CREATE DATABASE ${name}`)
  const url = new URL(inject('postgres'))
  url.pathname = `/${name}`
  const db = connect(url.href)
  return { db, url: url.href, drop: async () => { await db.close(); await root.run(`DROP DATABASE ${name} WITH (FORCE)`); await root.close() } }
}

export interface Ctx { app: FastifyInstance; db: Db; mails: Mail[]; storage: string; routes: RouteOptions[]; close: () => Promise<void>; visitor: () => Client; admin: () => Promise<Client>; user: () => Promise<Client> }

export async function start(limits: Partial<FastifyInstance['limits']> = {}, { env = {}, assistant, issuers }: { env?: Record<string, string>; assistant?: SeoAssistant; issuers?: { google: string; microsoft: string } } = {}): Promise<Ctx> {
  const { db, url, drop } = await freshDb()
  await initDatabase(db, { data: false })
  const storage = await mkdtemp(join(tmpdir(), 'tercet-files-'))
  const mails: Mail[] = []
  const config = loadConfig({ NODE_ENV: 'test', PUBLIC_URL: ORIGIN, DATABASE_URL: url, SESSION_SECRET: 't'.repeat(40), STORAGE_DIR: storage, MAIL_TO: 'equipe@site.test', ...env })
  const routes: RouteOptions[] = []
  const app = await buildApp({ config, logger: false, ...(assistant ? { assistant } : {}), ...(issuers ? { issuers } : {}), onRoute: (r) => { routes.push(r) }, mail: async (m) => { mails.push(m) }, limits: { login: 1000, formMinAgeMs: 0, ...limits } })
  const hash = await hashPassword(PASSWORD)
  await db.run("INSERT INTO users (username, password_hash, role) VALUES ('chef', $1, 'admin'), ('redac', $1, 'user')", [hash])
  const visitor = () => new Client(app)
  const login = async (username: string) => { const c = visitor(); await c.login(username); return c }
  return { app, db, mails, storage, routes, visitor, admin: () => login('chef'), user: () => login('redac'),
    close: async () => { await app.close(); await drop(); await rm(storage, { recursive: true, force: true }) } }
}

/** Small browser: keeps the cookies and the CSRF token of the last page. */
export class Client {
  cookie = ''
  csrf = ''
  readonly app: FastifyInstance
  constructor(app: FastifyInstance) { this.app = app }
  async send(options: InjectOptions) {
    const res = await this.app.inject({ ...options, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), ...options.headers } })
    const set = res.cookies.find((c) => c.name === 'tercet')
    if (set) this.cookie = set.value ? `tercet=${encodeURIComponent(set.value)}` : ''
    this.csrf = /name="_csrf" value="([^"]+)"/.exec(res.body)?.[1] ?? (/^application\/json/.test(String(res.headers['content-type'])) ? res.json().csrf : undefined) ?? this.csrf
    return res
  }
  get(url: string) { return this.send({ method: 'GET', url }) }
  post(url: string, data: Row = {}, options: { csrf?: string | null; headers?: Record<string, string> } = {}) {
    const body = new URLSearchParams()
    const csrf = options.csrf === undefined ? this.csrf : options.csrf
    if (csrf) body.set('_csrf', csrf)
    for (const [k, v] of Object.entries(data)) for (const one of [v].flat()) body.append(k, String(one))
    return this.send({ method: 'POST', url, payload: body.toString(), headers: { 'content-type': 'application/x-www-form-urlencoded', ...options.headers } })
  }
  /** Call to the back-office API: "/pages" means /admin/api/pages. */
  api(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: Row, { csrf = this.csrf, headers = {} }: { csrf?: string | null; headers?: Record<string, string> } = {}) {
    return this.send({ method, url: `/admin/api${url}`, ...(body ? { payload: body } : {}), headers: { accept: 'application/json', ...(csrf ? { 'x-csrf-token': csrf } : {}), ...headers } })
  }
  upload(url: string, name: string, content: Buffer, fields: Row = {}, csrf: string | null = this.csrf) {
    const b = 'limite-test'
    const parts = Object.entries({ ...(csrf ? { _csrf: csrf } : {}), ...fields }).map(([k, v]) => `--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join('')
    const payload = Buffer.concat([Buffer.from(`${parts}--${b}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`), content, Buffer.from(`\r\n--${b}--\r\n`)])
    return this.send({ method: 'POST', url, payload, headers: { 'content-type': `multipart/form-data; boundary=${b}` } })
  }
  async login(username: string, password = PASSWORD) { await this.api('GET', '/session'); return this.api('POST', '/login', { username, password }) }
  async loginMember(token: string, email: string, password = PASSWORD) { await this.get(`/espace?myspace=${token}`); const r = await this.post('/espace/connexion', { myspace: token, email, password }); if (r.statusCode === 303) await this.get('/espace/mes-informations'); return r }
}

export const add = async (db: Db, table: string, row: Row): Promise<number> => {
  const k = Object.keys(row)
  return (await db.one(`INSERT INTO ${table} (${k.join(', ')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, Object.values(row)))!.id
}
/** Published, except with "published: false". */
export async function addPage(db: Db, { published = true, ...page }: Row, html = '<p>Texte</p>', type = 'content') {
  const id = await add(db, 'pages', { title: page.slug, position: 1, ...page })
  const section = await add(db, 'sections', { page_id: id, title: 'Section', position: 1 })
  const content = await add(db, 'contents', { section_id: section, title: 'Contenu', html, type, position: 1 })
  if (published) await publishPages(db, [id], 'test')
  return { id, section, content }
}
