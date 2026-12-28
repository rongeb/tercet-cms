import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, type Db } from '../../src/db.ts'
import { start, type Ctx } from './helpers.ts'

let ctx: Ctx
beforeAll(async () => { ctx = await start() })
afterAll(() => ctx.close())

describe('connexion PostgreSQL coupée pendant une transaction', () => {
  const cut = async (db: Db) => {
    const crashes: unknown[] = []
    const others = process.listeners('uncaughtException')
    process.removeAllListeners('uncaughtException')
    process.on('uncaughtException', (e) => crashes.push(e))
    try {
      await expect(db.tx(async (q) => {
        const { pid } = (await q.one('SELECT pg_backend_pid() AS pid'))!
        setTimeout(() => { void ctx.db.run('SELECT pg_terminate_backend($1)', [pid]) }, 100)
        await q.run('SELECT pg_sleep(5)')
      })).rejects.toThrow()
      await new Promise((r) => setTimeout(r, 300))
      expect(await db.one('SELECT 1 AS un')).toEqual({ un: 1 })
    } finally {
      process.removeAllListeners('uncaughtException')
      for (const listener of others) process.on('uncaughtException', listener)
    }
    expect(crashes).toEqual([])
  }
  it('n’arrête pas le serveur', () => cut(ctx.app.db))
  it('n’arrête pas les commandes', async () => {
    const db = connect(ctx.app.config.DATABASE_URL)
    try { await cut(db) } finally { await db.close() }
  })
})
