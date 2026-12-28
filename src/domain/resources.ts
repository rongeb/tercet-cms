import { Type } from 'typebox'
import type { Db, Queryable, Row } from '../db.ts'
import { msg } from '../messages.ts'
import { cleanHtml } from '../security/html.ts'
import { contentUrl } from './pages.ts'
import { STATE, STATE_JOIN, lockDraft } from './publishing.ts'
import { hashPassword, passwordProblem } from '../security/password.ts'
import { randomToken } from '../security/tokens.ts'
import { collapsed, email, numeric, oneOf, rule, standard, text, trimmed, urlOrPath, type Rule } from '../validation.ts'
import { pageTemplates } from '../view.ts'

/** Input error attached to a form field. */
export class FieldError extends Error {
  readonly field: string
  constructor(field: string, message: string) { super(message); this.field = field }
}

/** Without a label, the interface translates the value (options.<field>.<value>). */
export type Option = { value: string | number; label?: string }
/** Labels are in locales/*.json: resources.<key>.fields.<field>. */
export interface Field {
  name: string
  type: 'text' | 'textarea' | 'html' | 'number' | 'checkbox' | 'select' | 'password' | 'email' | 'image' | 'gps'
  rule: Rule
  /** A help text exists: resources.<key>.help.<field>. */
  help?: boolean
  options?: (db: Queryable) => Promise<Option[]> | Option[]
  /** Content types for which the field is shown. */
  only?: string[]
  initial?: unknown
}
export interface Resource {
  key: string
  admin?: boolean
  /** Part of a page's draft: nothing changes online before publication. */
  draft?: boolean
  readonly?: boolean
  noCreate?: boolean
  fields: Field[]
  columns: { key: string; format?: 'date' | 'bool' | 'visible' | 'status' }[]
  /** List query, with no data coming from the user. */
  list: string
  table: string
  /** An introduction text, or a warning before deletion, exists in the translations. */
  intro?: boolean
  deleteWarning?: boolean
  prepare?: (ctx: { db: Queryable; values: Row; id?: number; actorId: number; passwordless: boolean }) => Promise<Row> | Row
  beforeDelete?: (ctx: { db: Queryable; id: number; actorId: number; admin: boolean }) => Promise<void>
  /** Gives the number of the page to show in the preview; without this query, there is no preview before saving. */
  previewPage?: string
  /** Side effects after saving, in the same transaction. */
  after?: (ctx: { db: Queryable; id: number; values: Row; actorId: number }) => Promise<void>
}

const required = (max: number) => text(max, 1)
const range = { minimum: -1000, maximum: 1_000_000 }
const integer = rule(Type.Integer(range), { clean: numeric, error: ({ keyword }) => (keyword === 'type' ? msg('integer') : msg('range', { min: range.minimum, max: range.maximum })) })
const ref = rule(Type.Integer({ minimum: 1, maximum: 2_147_483_647 }), { clean: numeric, error: msg('choice') })
const optionalRef = rule(Type.String({ pattern: '^\\d{0,9}$' }), { clean: (v) => String(v ?? ''), then: (v) => (v ? Number(v) : null), error: msg('choice') })
const flag = rule(Type.Unknown(), { then: (v) => v === true || v === '1' || v === 'on' })
const html = rule(Type.String({ maxLength: 500_000 }), { then: cleanHtml, error: (p) => (p.keyword === 'maxLength' ? msg('contentTooLong') : standard(p)) })
const anyText = rule(Type.String())
const choice = (...values: string[]) => rule(oneOf(values))
const password = rule(Type.String({ maxLength: 500 }))
const position: Field = { name: 'position', type: 'number', rule: integer, initial: 1, help: true }

const RESERVED = ['admin', 'espace', 'api', 'assets', 'vendor', 'filesbank', 'admin-assets', 'health', 'contact', 'commentaire', 'recherche',
  'sitemap', 'robots', 'llms', 'favicon']
export const slugify = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9_]+/g, '-').replace(/^[-_]+|-+$/g, '').slice(0, 100)

const options = {
  spaces: (db: Queryable) => db.rows<Option>('SELECT id AS value, name AS label FROM spaces ORDER BY name'),
  pages: (db: Queryable) => db.rows<Option>(`SELECT p.id AS value, p.title || coalesce(' (' || s.name || ')', '') AS label FROM pages p LEFT JOIN spaces s ON s.id = p.space_id ORDER BY p.scope, p.position, p.title`),
  sections: (db: Queryable) => db.rows<Option>(`SELECT s.id AS value, p.title || ' › ' || s.title AS label FROM sections s JOIN pages p ON p.id = s.page_id ORDER BY p.position, p.id, s.position`),
  contents: (db: Queryable) => db.rows<Option>(`SELECT c.id AS value, p.title || ' › ' || s.title || ' › ' || c.title AS label FROM contents c JOIN sections s ON s.id = c.section_id JOIN pages p ON p.id = s.page_id WHERE c.type <> 'link' ORDER BY p.position, s.position, c.position`),
  articles: (db: Queryable) => db.rows<Option>(`SELECT DISTINCT ON (id) id AS value, title AS label FROM (SELECT id, title, 1 AS rank FROM contents WHERE type = 'blog' UNION ALL SELECT id, title, 2 FROM live_contents WHERE type = 'blog') a ORDER BY id DESC, rank`),
}

export const CONTENT_TYPES: Option[] = [
  { value: 'content' }, { value: 'gallery' }, { value: 'blog' }, { value: 'map' }, { value: 'link' },
]
const coordinate = (limit: number) => Type.Number({ minimum: -limit, maximum: limit })
const degrees = (value: string | undefined) => (value ? Number(value.replace(',', '.')) : NaN)
const Points = Type.Array(Type.Object({ latitude: coordinate(90), longitude: coordinate(180), description: Type.String({ maxLength: 300 }) }), { maxItems: 100 })
/** One line per point: latitude ; longitude ; description */
const gps = rule(Points, {
  error: msg('gps'),
  clean: (raw) => (typeof raw !== 'string' ? raw : raw.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [latitude, longitude, ...rest] = l.split(';').map((p) => p.trim())
    return { latitude: degrees(latitude), longitude: degrees(longitude), description: collapsed(rest.join('; ')) }
  })),
})

/** Starting point of a link: a copy of the original. The copy is independent afterwards. */
export const linkCopy = (db: Queryable, sourceId: number) =>
  db.one("SELECT id AS source_id, title, subtitle, html, image, image2, author, themes, text1, text2, text3, gps FROM contents WHERE id = $1 AND type <> 'link'", [sourceId])

export const draftContentUrl = async (db: Queryable, id: number) => {
  const found = await db.one('SELECT c.id, p.slug, p.scope FROM contents c JOIN sections s ON s.id = c.section_id JOIN pages p ON p.id = s.page_id WHERE c.id = $1', [id])
  return found ? contentUrl(found) : ''
}

const touchPage = (sql: string) => async ({ db, id }: { db: Queryable; id: number }) => { await db.run(sql, [id]) }

/** Checks and hashes the password; when editing, an empty field keeps the old one. */
async function withPassword(values: Row, id: number | undefined, identity: string, optional = false): Promise<Row> {
  const { password: plain, ...rest } = values
  if (!plain && (id || optional)) return rest
  const problem = passwordProblem(plain ?? '', [identity])
  if (problem) throw new FieldError('password', problem)
  return { ...rest, password_hash: await hashPassword(plain) }
}

async function assertNotLastAdmin(db: Queryable, id: number) {
  // The lock prevents two administrators from demoting each other at the same moment.
  const admins = await db.rows("SELECT id FROM users WHERE role = 'admin' FOR UPDATE")
  if (admins.length === 1 && admins[0]!.id === id) throw new FieldError('role', msg('lastAdmin'))
}

/** Deleting a page removes it from the site: like unpublishing it, this is reserved for administrators. */
async function assertNotLive(db: Queryable, where: 'id' | 'space_id', id: number) {
  if (await db.one(`SELECT 1 FROM live_pages WHERE ${where} = $1`, [id])) throw new FieldError('id', msg('deleteLive'))
}

export const RESOURCES: Resource[] = [
  {
    key: 'pages', draft: true, deleteWarning: true, table: 'pages',
    list: `SELECT p.*, s.name AS area, ${STATE} FROM pages p LEFT JOIN spaces s ON s.id = p.space_id ${STATE_JOIN} ORDER BY p.scope, p.space_id, p.position, p.id`,
    columns: [{ key: 'title' }, { key: 'slug' }, { key: 'area' }, { key: 'position', format: 'visible' }, { key: 'state', format: 'status' }],
    fields: [
      { name: 'title', type: 'text', rule: required(128) },
      { name: 'slug', type: 'text', rule: text(128), help: true },
      { name: 'template', type: 'select', initial: 'default', rule: anyText, help: true,
        options: () => [...new Set([...pageTemplates('public'), ...pageTemplates('private')])].map((t) => ({ value: t, label: t })) },
      position,
      { name: 'scope', type: 'select', initial: 'public', rule: choice('public', 'private'), options: () => [{ value: 'public' }, { value: 'private' }] },
      { name: 'space_id', type: 'select', rule: optionalRef, options: async (db) => [{ value: '', label: '—' }, ...await options.spaces(db)] },
      { name: 'contact_form', type: 'checkbox', rule: flag },
      { name: 'comment_form', type: 'checkbox', rule: flag },
      { name: 'update_form', type: 'checkbox', rule: flag },
      { name: 'upload_form', type: 'checkbox', rule: flag },
    ],
    prepare: ({ values }) => {
      const slug = slugify(values.slug || values.title)
      if (!slug) throw new FieldError('slug', msg('slug'))
      if (RESERVED.includes(slug)) throw new FieldError('slug', msg('slugReserved'))
      if (values.scope === 'private' && !values.space_id) throw new FieldError('space_id', msg('spaceRequired'))
      if (!pageTemplates(values.scope).includes(values.template)) throw new FieldError('template', msg('template'))
      return { ...values, slug, space_id: values.scope === 'public' ? null : values.space_id }
    },
    previewPage: 'SELECT id FROM pages WHERE id = $1',
    beforeDelete: async ({ db, id, admin }) => { if (!admin) await assertNotLive(db, 'id', id) },
    after: touchPage('UPDATE pages SET updated_at = now() WHERE id = $1'),
  },
  {
    key: 'sections', draft: true, deleteWarning: true, table: 'sections',
    list: 'SELECT s.*, p.title AS page FROM sections s JOIN pages p ON p.id = s.page_id ORDER BY p.position, p.id, s.position, s.id',
    columns: [{ key: 'title' }, { key: 'page' }, { key: 'position', format: 'visible' }],
    fields: [
      { name: 'title', type: 'text', rule: required(128) },
      { name: 'page_id', type: 'select', rule: ref, options: options.pages },
      position,
    ],
    after: touchPage('UPDATE pages SET updated_at = now() WHERE id = (SELECT page_id FROM sections WHERE id = $1)'),
  },
  {
    key: 'contents', draft: true, table: 'contents',
    list: `SELECT c.id, c.title, c.type, c.position, c.updated_at, s.title AS section, p.title AS page FROM contents c
           JOIN sections s ON s.id = c.section_id JOIN pages p ON p.id = s.page_id ORDER BY p.position, p.id, s.position, s.id, c.position, c.id`,
    columns: [{ key: 'title' }, { key: 'type', format: 'status' }, { key: 'page' }, { key: 'section' }, { key: 'position', format: 'visible' }],
    fields: [
      { name: 'type', type: 'select', initial: 'content', rule: choice('content', 'gallery', 'blog', 'map', 'link'), options: () => CONTENT_TYPES },
      { name: 'source_id', type: 'select', only: ['link'], rule: optionalRef, options: options.contents, help: true },
      { name: 'section_id', type: 'select', rule: ref, options: options.sections },
      { name: 'title', type: 'text', rule: text(128) },
      { name: 'subtitle', type: 'text', rule: text(128) },
      position,
      { name: 'image', type: 'image', only: ['gallery', 'blog', 'link'], rule: urlOrPath },
      { name: 'image2', type: 'image', only: ['gallery', 'blog', 'link'], rule: urlOrPath },
      { name: 'author', type: 'text', only: ['blog', 'link'], rule: text(256) },
      { name: 'themes', type: 'text', only: ['blog', 'link'], rule: text(256), help: true },
      { name: 'text1', type: 'text', only: ['blog', 'link'], rule: text(256) },
      { name: 'text2', type: 'text', only: ['blog', 'link'], rule: text(256) },
      { name: 'text3', type: 'text', only: ['blog', 'link'], rule: text(256) },
      { name: 'gps', type: 'gps', only: ['map', 'link'], rule: gps, help: true },
      { name: 'html', type: 'html', rule: html },
    ],
    prepare: ({ values, id }) => {
      // A link already created can still be edited if its original has been deleted.
      if (values.type === 'link' && !values.source_id && !id) throw new FieldError('source_id', msg('required'))
      return { ...values, ...(values.type === 'link' ? {} : { source_id: null }), ...(values.gps ? { gps: JSON.stringify(values.gps) } : {}), updated_at: new Date() }
    },
    previewPage: 'SELECT s.page_id AS id FROM sections s JOIN contents c ON c.section_id = s.id WHERE c.id = $1',
    after: touchPage('UPDATE pages SET updated_at = now() WHERE id = (SELECT s.page_id FROM contents c JOIN sections s ON s.id = c.section_id WHERE c.id = $1)'),
  },
  {
    key: 'html-templates', table: 'html_templates',
    list: 'SELECT id, label FROM html_templates ORDER BY label', columns: [{ key: 'label' }],
    intro: true,
    fields: [
      { name: 'label', type: 'text', rule: required(128) },
      { name: 'html', type: 'html', rule: html },
    ],
  },
  {
    key: 'messages', table: 'messages', readonly: true, noCreate: true,
    list: 'SELECT id, kind, name, email, left(body, 80) AS extract, created_at FROM messages ORDER BY created_at DESC, id DESC LIMIT 1000',
    columns: [{ key: 'created_at', format: 'date' }, { key: 'name' }, { key: 'email' }, { key: 'extract' }],
    fields: [
      { name: 'kind', type: 'text', rule: text(50) }, { name: 'name', type: 'text', rule: text(256) },
      { name: 'company', type: 'text', rule: text(256) }, { name: 'email', type: 'text', rule: text(256) },
      { name: 'body', type: 'textarea', rule: anyText },
    ],
  },
  {
    key: 'comments', table: 'comments',
    list: `SELECT c.id, c.name, c.status, c.created_at, left(c.body, 80) AS extract, coalesce(ct.title, lc.title, '') AS article FROM comments c LEFT JOIN contents ct ON ct.id = c.content_id LEFT JOIN live_contents lc ON lc.id = c.content_id ORDER BY (c.status = 'pending') DESC, c.created_at DESC LIMIT 1000`,
    columns: [{ key: 'created_at', format: 'date' }, { key: 'name' }, { key: 'article' }, { key: 'extract' }, { key: 'status', format: 'status' }],
    fields: [
      { name: 'status', type: 'select', initial: 'pending', rule: choice('pending', 'visible', 'hidden'), options: () => [{ value: 'pending' }, { value: 'visible' }, { value: 'hidden' }] },
      { name: 'content_id', type: 'select', rule: ref, options: options.articles },
      { name: 'name', type: 'text', rule: required(256) }, { name: 'company', type: 'text', rule: text(256) },
      { name: 'email', type: 'text', rule: text(254) },
      { name: 'body', type: 'textarea', rule: rule(Type.String({ minLength: 1, maxLength: 5000 }), { clean: trimmed }) },
    ],
    prepare: async ({ db, values, id }) => {
      const page = await db.one(`SELECT s.page_id FROM contents c JOIN sections s ON s.id = c.section_id WHERE c.id = $1
        UNION ALL SELECT s.page_id FROM live_contents c JOIN live_sections s ON s.id = c.section_id WHERE c.id = $1 LIMIT 1`, [values.content_id])
      if (page) return { ...values, page_id: page.page_id }
      // The article no longer exists: its comment can still be edited.
      if (id && await db.one('SELECT 1 FROM comments WHERE id = $1 AND content_id = $2', [id, values.content_id])) return values
      throw new FieldError('content_id', msg('choice'))
    },
  },
  {
    key: 'spaces', deleteWarning: true, table: 'spaces',
    list: `SELECT s.*, (SELECT count(*)::int FROM members m WHERE m.space_id = s.id) AS members, '/espace?myspace=' || s.token AS link FROM spaces s ORDER BY s.name`,
    columns: [{ key: 'name' }, { key: 'members' }, { key: 'link' }],
    intro: true,
    fields: [{ name: 'name', type: 'text', rule: required(255) }],
    prepare: ({ values, id }) => (id ? values : { ...values, token: randomToken() }),
    beforeDelete: async ({ db, id, admin }) => { if (!admin) await assertNotLive(db, 'space_id', id) },
  },
  {
    key: 'members', table: 'members',
    list: `SELECT m.id, m.email, trim(m.first_name || ' ' || m.last_name) AS name, m.company, m.validated, s.name AS space FROM members m JOIN spaces s ON s.id = m.space_id ORDER BY m.validated, m.email`,
    columns: [{ key: 'email' }, { key: 'name' }, { key: 'company' }, { key: 'space' }, { key: 'validated', format: 'bool' }],
    fields: [
      { name: 'space_id', type: 'select', rule: ref, options: options.spaces },
      { name: 'email', type: 'email', rule: email },
      { name: 'password', type: 'password', rule: password, help: true },
      { name: 'validated', type: 'checkbox', rule: flag },
      ...profileFields(),
    ],
    prepare: ({ values, id }) => withPassword(values, id, values.email),
    after: async ({ db, id, values }) => {
      if (values.password_hash || !values.validated) await db.run('DELETE FROM sessions WHERE member_id = $1', [id])
    },
  },
  {
    key: 'users', table: 'users', admin: true,
    list: 'SELECT id, username, role, last_login_at FROM users ORDER BY username',
    columns: [{ key: 'username' }, { key: 'role', format: 'status' }, { key: 'last_login_at', format: 'date' }],
    fields: [
      { name: 'username', type: 'text', rule: text(128, 3) },
      { name: 'role', type: 'select', initial: 'user', rule: choice('user', 'admin'), options: () => [{ value: 'user' }, { value: 'admin' }] },
      { name: 'password', type: 'password', rule: password, help: true },
    ],
    prepare: async ({ db, values, id, actorId, passwordless }) => {
      if (id && values.role !== 'admin') await assertNotLastAdmin(db, id)
      const prepared = await withPassword(values, id, values.username, passwordless)
      // A password chosen by someone else is temporary.
      return prepared.password_hash && id !== actorId ? { ...prepared, must_change_password: true } : prepared
    },
    beforeDelete: async ({ db, id, actorId }) => {
      if (id === actorId) throw new FieldError('id', msg('ownAccount'))
      await assertNotLastAdmin(db, id)
    },
    after: async ({ db, id, values, actorId }) => {
      if (values.password_hash && id !== actorId) await db.run('DELETE FROM sessions WHERE user_id = $1', [id])
    },
  },
]

export function profileFields(): Field[] {
  const definitions: [string, number][] = [
    ['first_name', 256], ['last_name', 256], ['company', 256], ['street_number', 10], ['street1', 256], ['street2', 256], ['street3', 256],
    ['zipcode', 15], ['city', 256], ['home_phone', 50], ['mobile_phone', 50],
  ]
  return [...definitions.map(([name, max]): Field => ({ name, type: 'text', rule: text(max) })),
    { name: 'website', type: 'text', rule: urlOrPath }]
}

/** Validates a form. Unexpected fields are ignored, which prevents writing to other columns. */
export function parseFields(fields: Field[], body: Row): { values: Row; errors: Record<string, string> } {
  const values: Row = {}
  const errors: Record<string, string> = {}
  for (const field of fields) {
    const raw = body[field.name]
    const result = field.rule.check(raw ?? '')
    if ('error' in result) errors[field.name] = result.error
    else values[field.name] = result.value
  }
  return { values, errors }
}

export const fieldsFor = (resource: Resource, type?: string) =>
  resource.key === 'contents' ? resource.fields.filter((f) => !f.only || f.only.includes(type ?? 'content')) : resource.fields

/** Column names come from the definitions above, never from the request. */
export async function saveRow(db: Queryable, table: string, values: Row, id?: number): Promise<number> {
  const columns = Object.keys(values)
  const params = Object.values(values)
  if (id) {
    const count = await db.run(`UPDATE ${table} SET ${columns.map((c, i) => `${c} = $${i + 1}`).join(', ')} WHERE id = $${columns.length + 1}`, [...params, id])
    if (!count) throw new FieldError('id', msg('gone'))
    return id
  }
  const row = await db.one(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, params)
  return row!.id
}

const UNIQUE: Record<string, [string, string]> = {
  pages_slug_key: ['slug', msg('slugTaken')],
  live_pages_slug_key: ['slug', msg('slugTaken')],
  users_username_key: ['username', msg('usernameTaken')],
  members_space_email_key: ['email', msg('emailTaken')],
}
export function toFieldError(error: unknown): FieldError | undefined {
  if (error instanceof FieldError) return error
  const { code, constraint } = error as { code?: string; constraint?: string }
  if (code === '23505' && constraint && UNIQUE[constraint]) return new FieldError(...UNIQUE[constraint])
  if (code === '23503') return new FieldError('id', msg('linkGone'))
  return undefined
}

export interface Form { body: Row; id?: number | undefined; actorId: number; /** An account can be created without a password: it will sign in with Google or Microsoft. */ passwordless?: boolean }
export type Outcome<T> = { result: T } | { errors: Record<string, string> }

/** Validates then writes a form. With "dryRun", `then` sees the result, then everything is rolled back. */
export async function submitForm<T>(db: Db, resource: Resource, { body: raw, id, actorId, passwordless = false }: Form, mode: 'tx' | 'dryRun', then: (q: Queryable, id: number) => Promise<T> | T): Promise<Outcome<T>> {
  let body = raw
  if (resource.key === 'contents') {
    // The type of an existing content does not change.
    const existing = id && await db.one('SELECT type FROM contents WHERE id = $1', [id])
    body = { ...raw, type: (existing && existing.type) || String(raw.type ?? 'content') }
  }
  const { values, errors } = parseFields(fieldsFor(resource, body.type), body)
  if (Object.keys(errors).length) return { errors }
  const ctx = { actorId, ...(id ? { id } : {}) }
  try {
    return { result: await db[mode](async (q) => {
      if (resource.draft) await lockDraft(q, 'edit')
      const prepared = resource.prepare ? await resource.prepare({ ...ctx, passwordless, db: q, values }) : values
      const savedId = await saveRow(q, resource.table, prepared, id)
      await resource.after?.({ db: q, id: savedId, values: prepared, actorId })
      return then(q, savedId)
    }) }
  } catch (error) {
    const known = toFieldError(error)
    if (!known) throw error
    return { errors: { [known.field]: known.message } }
  }
}
