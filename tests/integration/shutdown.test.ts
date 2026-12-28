import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { connect as dial, createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ROOT } from '../../src/root.ts'
import { initDatabase } from '../../src/database.ts'
import { ORIGIN, freshDb } from './helpers.ts'

let dir = ''
let base: Awaited<ReturnType<typeof freshDb>>
beforeAll(async () => { base = await freshDb(); await initDatabase(base.db, { data: false }); dir = await mkdtemp(join(tmpdir(), 'tercet-arret-')) })
afterAll(async () => { await base.drop(); await rm(dir, { recursive: true, force: true }) })

function launch(port: number, databaseUrl = base.url) {
  const child = spawn(process.execPath, [resolve(ROOT, 'tests/integration/stoppable.ts')], { stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...process.env, NODE_ENV: 'development', PORT: String(port), PUBLIC_URL: ORIGIN, DATABASE_URL: databaseUrl, SESSION_SECRET: 's'.repeat(40), STORAGE_DIR: dir } })
  let output = ''
  // Port 0: the system picks a free one, which the server announces in its log.
  const ready = new Promise<number>((done) => { child.stdout.on('data', (part) => { output += part; const found = /listening at http:\/\/127\.0\.0\.1:(\d+)/.exec(output); if (found) done(Number(found[1])) }) })
  return { child, ready, output: () => output, exit: once(child, 'exit') as Promise<[number]> }
}

describe('arrêt du serveur', () => {
  it('est immédiat sans requête, et prend 10 secondes au plus avec une requête bloquée', async () => {
    const quiet = launch(0)
    await quiet.ready
    const stuck = launch(0)
    const socket = dial(await stuck.ready, '127.0.0.1').on('error', () => {})
    try {
      socket.write('POST /api/search HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{')
      await new Promise((r) => setTimeout(r, 300))
      const started = Date.now()
      quiet.child.stdin.end()
      stuck.child.stdin.end()
      expect((await quiet.exit)[0]).toBe(0)
      expect(Date.now() - started).toBeLessThan(5_000)
      expect((await stuck.exit)[0]).toBe(1)
      expect(Date.now() - started).toBeLessThan(13_000)
    } finally { socket.destroy(); quiet.child.kill(); stuck.child.kill() }
  }, 45_000)
  it('signale une erreur si le port est déjà pris', async () => {
    const busy = createServer().listen(0, '127.0.0.1')
    await once(busy, 'listening')
    const blocked = launch((busy.address() as AddressInfo).port)
    try { expect((await blocked.exit)[0]).toBe(1) } finally { busy.close(); blocked.child.kill() }
  }, 30_000)
})

describe('démarrage et journal', () => {
  it('refuse une base vide en disant quoi faire', async () => {
    const empty = await freshDb()
    const server = launch(0, empty.url)
    try {
      expect((await server.exit)[0]).toBe(1)
      expect(server.output()).toContain('npm run db:init')
      expect(server.output()).not.toContain(new URL(empty.url).password + '@')
    } finally { server.child.kill(); await empty.drop() }
  }, 30_000)
  it('signale les e-mails non réglés et n’écrit ni jeton ni cookie', async () => {
    const server = launch(0)
    try {
      const url = `http://127.0.0.1:${await server.ready}`
      expect(server.output()).toContain('SMTP_URL et MAIL_FROM absents')
      const headers = { cookie: 'tercet=COOKIE-SECRET', authorization: 'Bearer ENTETE-SECRET' }
      await fetch(`${url}/espace?myspace=ESPACE-SECRET`, { headers })
      await fetch(`${url}/espace/nouveau-mot-de-passe?token=LIEN-SECRET`, { headers })
      await fetch(`${url}/admin/auth/google/callback?code=CODE-SECRET&state=x`, { headers, redirect: 'manual' })
      await expect.poll(() => server.output()).toContain('/admin/auth/google/callback')
      expect(server.output()).toContain('"url":"/espace/nouveau-mot-de-passe"')
      expect(server.output()).not.toContain('SECRET')
    } finally { server.child.stdin.end(); await server.exit; server.child.kill() }
  }, 30_000)
})
