import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, inject, it } from 'vitest'
import { connect } from '../../src/db.ts'
import { ROOT } from '../../src/root.ts'

const base = `t_cli_${randomBytes(4).toString('hex')}`
const account = `c_${randomBytes(4).toString('hex')}`
const SECRET = 'p#a%s@s/:? é'
let dir = ''
const at = (change: (url: URL) => void) => { const url = new URL(inject('postgres')); url.pathname = `/${base}`; change(url); return url.href }

/** Runs the command with a real .env file, like npm run. */
async function cli(url: string, script = 'db-init', ...args: string[]) {
  const file = join(dir, `${randomBytes(4).toString('hex')}.env`)
  await writeFile(file, `DATABASE_URL=${url}\nSTORAGE_DIR=${dir.replaceAll('\\', '/')}\n`)
  const { DATABASE_URL: _url, STORAGE_DIR: _dir, ...env } = process.env
  return new Promise<{ code: number; text: string }>((done) => {
    execFile(process.execPath, [`--env-file=${file}`, `src/cli/${script}.ts`, ...args], { cwd: ROOT, env }, (error, out, err) => done({ code: Number(error?.code ?? 0), text: out + err }))
  })
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tercet-cli-'))
  const root = connect(inject('postgres'))
  await root.run(`CREATE ROLE ${account} LOGIN PASSWORD '${SECRET}'`)
  await root.close()
})
afterAll(async () => {
  const root = connect(inject('postgres'))
  await root.run(`DROP DATABASE IF EXISTS ${base} WITH (FORCE)`)
  await root.run(`DROP ROLE ${account}`)
  await root.close()
  await rm(dir, { recursive: true, force: true })
})

it('explique chaque échec de connexion, sans montrer le mot de passe', async () => {
  const raw = at((u) => { u.username = account; u.password = 'XX' }).replace('XX', SECRET)
  const cases: [string, RegExp][] = [
    ['', /DATABASE_URL is missing/],
    [raw, /unreadable or cut off[\s\S]*%23/],
    [at((u) => { u.port = '1' }), /No PostgreSQL answers on 127\.0\.0\.1:1/],
    [at((u) => { u.hostname = 'introuvable.invalid' }), /Server not found: introuvable\.invalid/],
    [at((u) => { u.username = account; u.password = 'mauvais' }), /Password refused for the account/],
    [at((u) => { u.username = account; u.password = encodeURIComponent(SECRET) }), /is not allowed to create/],
  ]
  for (const [url, expected] of cases) {
    const { code, text } = await cli(url)
    expect(text).toMatch(expected)
    expect(code).toBe(1)
    expect(text).not.toContain('a%s')
    expect(text).not.toMatch(/\bat .*\.ts:\d+/)
  }
}, 40_000)

it('annonce la connexion, crée la base, puis ne change plus rien', async () => {
  expect((await cli(at(() => {}), 'create-admin', 'essai')).text).toMatch(/does not exist.*db:init/)
  const first = await cli(at(() => {}))
  expect(first.text).toMatch(/Database created\s+Connected: PostgreSQL \d+.*database “t_cli_.*\s+Tables and site data/)
  expect(first.code).toBe(0)
  expect(await readdir(join(dir, 'filesbank'))).toContain('demo-carousel-1.jpg')
  expect((await cli(at(() => {}))).text).toMatch(/Connected[\s\S]*already initialised/)
  expect((await cli(at(() => {}), 'create-admin', 'essai')).text).toMatch(/Temporary password/)
}, 40_000)

it('redonne l’accès à un administrateur existant et ferme ses sessions', async () => {
  const url = at(() => {})
  await cli(url)
  const create = (...args: string[]) => cli(url, 'create-admin', ...args)
  const first = /Temporary password: (\S+)/.exec((await create('perdu')).text)![1]!
  const db = connect(url)
  try {
    await db.run("UPDATE users SET role = 'user', must_change_password = false WHERE username = 'perdu'")
    await db.run("INSERT INTO sessions SELECT '\\x01', '{}', id, NULL, now() + interval '1 hour' FROM users WHERE username = 'perdu'")
    const again = await create('PERDU')
    expect([again.code, /Temporary password: (\S+)/.exec(again.text)![1] === first]).toEqual([0, false])
    expect(await db.rows("SELECT role, must_change_password FROM users WHERE lower(username) = 'perdu'")).toEqual([{ role: 'admin', must_change_password: true }])
    expect(await db.rows('SELECT 1 FROM sessions')).toEqual([])
    const refused = await create('ab')
    expect([refused.code, refused.text.includes('Usage: npm run admin:create')]).toEqual([1, true])
  } finally { await db.close() }
}, 40_000)
