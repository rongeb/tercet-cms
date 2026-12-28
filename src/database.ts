// Creates the database from the files in database/, run in the order of their number.
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import pg from 'pg'
import type { Db } from './db.ts'
import { ROOT } from './root.ts'

export const DATABASE_DIR = resolve(ROOT, 'database')
const SCHEMA = ['01_init.sql', '02_seo.sql', '03_admin_ui.sql']
const DATA = '04_site_data.sql'
/** In 01_init.sql: before this line, the creation of the database; after it, its tables. */
const CONNECT = '\\connect :"base"'

const read = async (file: string) => (await readFile(resolve(DATABASE_DIR, file), 'utf8')).replace(/\r\n/g, '\n')
async function initParts(): Promise<[creation: string, tables: string]> {
  const [creation, tables] = (await read(SCHEMA[0]!)).split(CONNECT)
  if (tables === undefined) throw new Error(`${SCHEMA[0]} : ligne « ${CONNECT} » introuvable`)
  return [creation!, tables]
}

const exists = async (db: Pick<Db, 'one'>) => !!(await db.one("SELECT to_regclass('pages') AS found"))!.found

const TIMEOUT_MS = 5_000
const SPECIAL = 'Dans .env, les caractères spéciaux du mot de passe doivent être codés : % → %25, # → %23, @ → %40, / → %2F, ? → %3F, : → %3A, espace → %20'

/** Checks the shape of the address before any connection. No message repeats its value: it contains a password. */
export function databaseUrl(value: string | undefined): string {
  if (!value) throw new ConnectionError('DATABASE_URL est absent : copiez .env.example en .env et renseignez-le')
  try {
    const url = new URL(value)
    // "#" starts a comment in .env: the address is then cut before the database name.
    if (/^postgres(ql)?:$/.test(url.protocol) && url.hostname && decodeURIComponent(url.password) !== undefined && decodeURIComponent(url.pathname).length > 1) return value
  } catch { /* same message */ }
  throw new ConnectionError(`DATABASE_URL est illisible ou coupée. Forme attendue : postgres://compte:motdepasse@serveur:5432/base\n${SPECIAL}`)
}

export class ConnectionError extends Error {}

/** Turns a connection failure into a useful message; any other error is returned as is. */
export function explainConnection(error: unknown, connectionString: string): unknown {
  const { hostname, port, username, pathname } = new URL(connectionString)
  const server = `${hostname}:${port || 5432}`
  const code = (error as { code?: string } | undefined)?.code ?? ''
  const text = {
    ECONNREFUSED: `Aucun PostgreSQL ne répond sur ${server} : vérifiez qu'il est démarré et que le port est le bon`,
    ENOTFOUND: `Serveur introuvable : ${hostname}`,
    ETIMEDOUT: `${server} ne répond pas : vérifiez l'adresse et le pare-feu`,
    '28P01': `Mot de passe refusé pour le compte « ${decodeURIComponent(username)} » sur ${server}\n${SPECIAL}`,
    28000: `Accès refusé au compte « ${decodeURIComponent(username)} » sur ${server}`,
    42501: `Le compte « ${decodeURIComponent(username)} » n'a pas les droits nécessaires pour créer la base ou ses tables`,
    '3D000': `La base « ${decodeURIComponent(pathname.slice(1))} » n'existe pas : lancez « npm run db:init »`,
  }[code] ?? (/timeout/i.test(String((error as Error | undefined)?.message)) ? `${server} ne répond pas : vérifiez l'adresse et le pare-feu` : undefined)
  return text ? new ConnectionError(text) : error
}

/** Really connects to the database and describes the connection obtained. */
export async function checkConnection(db: Db): Promise<string> {
  const row = (await db.one("SELECT current_setting('server_version') AS version, current_database() AS base, current_user AS account"))!
  return `PostgreSQL ${row.version}, base « ${row.base} », compte « ${row.account} »`
}

/** Creates the database named by the address if it is missing. Returns true if it has just been created. */
export async function createDatabase(connectionString: string): Promise<boolean> {
  const target = new pg.Client({ connectionString, connectionTimeoutMillis: TIMEOUT_MS })
  try {
    // With a hosting provider, the database often exists already and the "postgres" database is out of reach: it is then left alone.
    await target.connect()
    return false
  } catch (error) {
    if ((error as { code?: string }).code !== '3D000') throw error
  } finally { await target.end().catch(() => {}) }

  const url = new URL(connectionString)
  const base = decodeURIComponent(url.pathname.slice(1))
  url.pathname = '/postgres'
  const admin = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: TIMEOUT_MS })
  await admin.connect()
  try {
    // Lines starting with "\" are psql commands; there, \gexec runs the text returned by the query, as done here.
    const sql = (await initParts())[0].replace(/^\\.*$/gm, '').replaceAll(":'base'", () => pg.escapeLiteral(base))
    const { rows } = await admin.query<{ format: string }>(sql)
    for (const row of rows) await admin.query(row.format)
    return rows.length > 0
  } finally { await admin.end() }
}

/** Creates the tables, and the site data unless told otherwise. Everything succeeds or nothing is written. Returns false if the database was already initialised. */
export async function initDatabase(db: Db, { data = true } = {}): Promise<boolean> {
  const sql = [(await initParts())[1], ...await Promise.all([...SCHEMA.slice(1), ...(data ? [DATA] : [])].map(read))]
  return db.tx(async (q) => {
    await q.run('SELECT pg_advisory_xact_lock(727401)')
    if (await exists(q)) return false
    for (const file of sql) await q.run(file)
    return true
  })
}

export async function requireDatabase(db: Db): Promise<void> {
  if (!(await exists(db))) throw new ConnectionError('La base est vide : lancez « npm run db:init »')
}
