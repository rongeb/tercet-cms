import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { connect, type Db } from '../../src/db.ts'
import { initDatabase } from '../../src/database.ts'
import { ABSOLUTE_MS, IDLE_MS, PgSessionStore } from '../../src/security/session-store.ts'
import { freshDb } from './helpers.ts'

let base: Awaited<ReturnType<typeof freshDb>>
let db: Db
let store: PgSessionStore
beforeAll(async () => { base = await freshDb(); db = base.db; await initDatabase(db, { data: false }); store = new PgSessionStore(db) })
afterAll(() => base.drop())
beforeEach(() => db.run('DELETE FROM sessions'))

type Call = 'get' | 'set' | 'destroy' | 'compareAndSet'
const run = (method: Call, ...args: unknown[]) => runOn(store, method, ...args)
const runOn = (target: PgSessionStore, method: Call, ...args: unknown[]) =>
  new Promise<any>((done, fail) => { (target[method] as (...a: unknown[]) => void).call(target, ...args, (error: unknown, value: unknown) => (error ? fail(error as Error) : done(value))) })
const session = (generation: string, extra = {}) => ({ startedAt: Date.now(), __fastifySessionMetadata: { generation }, ...extra })
const count = async () => (await db.one('SELECT count(*)::int AS n FROM sessions'))!.n as number

describe('sessions dans PostgreSQL', () => {
  it('rend ce qui a été enregistré, et rien pour un identifiant inconnu', async () => {
    await run('set', 'a', session('g1', { flash: 'é' }))
    expect(await run('get', 'a')).toMatchObject({ flash: 'é' })
    expect(await run('get', 'b')).toBeNull()
  })
  it('n’écrase jamais une session existante par une nouvelle', async () => {
    await run('set', 'a', session('g1', { flash: 'première' }))
    await expect(run('set', 'a', session('g2', { flash: 'seconde' }))).rejects.toThrow()
    expect((await run('get', 'a')).flash).toBe('première')
  })
  it('met à jour la même session, mais pas depuis une copie dépassée', async () => {
    await run('set', 'a', session('g1'))
    await run('compareAndSet', 'a', 'g1', session('g2', { flash: 'à jour' }))
    await expect(run('compareAndSet', 'a', 'g1', session('g3', { flash: 'dépassée' }))).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await run('get', 'a')).flash).toBe('à jour')
  })
  it('ne laisse pas une requête encore en cours recréer une session fermée', async () => {
    await run('set', 'a', session('g1'))
    await run('destroy', 'a')
    await expect(run('compareAndSet', 'a', 'g1', session('g1'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await count()).toBe(0)
  })
  it('ne prolonge pas une session déjà expirée', async () => {
    await run('set', 'a', session('g1'))
    await db.run("UPDATE sessions SET expires_at = now() - interval '1 second'")
    await expect(run('compareAndSet', 'a', 'g1', session('g1'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await run('get', 'a')).toBeNull()
  })
  it('n’accepte qu’une seule de deux écritures simultanées', async () => {
    await run('set', 'a', session('g1'))
    const results = await Promise.allSettled(['x', 'y'].map((flash) => run('compareAndSet', 'a', 'g1', session(`g-${flash}`, { flash }))))
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
  })
  it('expire sans activité, et au plus tard 12 heures après l’ouverture', async () => {
    const left = async (startedAt: number) => {
      await run('set', String(startedAt), session('g', { startedAt }))
      return (await db.one('SELECT extract(epoch FROM max(expires_at) - now())::float * 1000 AS ms FROM sessions'))!.ms as number
    }
    const near = (ms: number, expected: number) => expect(Math.abs(ms - expected)).toBeLessThan(10_000)
    near(await left(Date.now()), IDLE_MS)
    await db.run('DELETE FROM sessions')
    near(await left(Date.now() - ABSOLUTE_MS + 60_000), 60_000)
    await db.run('DELETE FROM sessions')
    const old = Date.now() - ABSOLUTE_MS - 1_000
    await left(old)
    expect(await run('get', String(old))).toBeNull()
  })
  it('n’efface au ménage que les sessions expirées', async () => {
    await run('set', 'a', session('g'))
    await run('set', 'b', session('g', { startedAt: Date.now() - ABSOLUTE_MS - 1_000 }))
    expect(await store.purge()).toBe(1)
    expect(await run('get', 'a')).not.toBeNull()
  })
  it('transmet une panne de la base au lieu d’ouvrir une session vide', async () => {
    const closed = connect(base.url)
    await closed.close()
    const broken = new PgSessionStore(closed)
    for (const [method, ...args] of [['get', 'a'], ['set', 'a', session('g')], ['compareAndSet', 'a', 'g', session('g')], ['destroy', 'a']] as [Call, ...unknown[]][]) {
      await expect(runOn(broken, method, ...args), method).rejects.toThrow()
    }
  })
})
