import pg from 'pg'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>
export interface Queryable {
  /** The SQL is always a constant in the code; data only goes through `params`. */
  rows<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>
  one<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T | undefined>
  run(sql: string, params?: unknown[]): Promise<number>
}
export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>
  /** Like tx, but everything is rolled back at the end, even on success: no data written, no notification sent. */
  dryRun<T>(fn: (q: Queryable) => Promise<T>): Promise<T>
  /** Listens to a NOTIFY channel on a dedicated connection, restored after a disconnection. Returns the function that stops it. */
  listen(channel: 'site_changed', on: { notify: () => void; state: (connected: boolean) => void }): () => Promise<void>
  close(): Promise<void>
}

function wrap(client: pg.Pool | pg.PoolClient): Queryable {
  return {
    rows: async <T extends Row>(sql: string, params?: unknown[]) => (await client.query(sql, params)).rows as T[],
    one: async <T extends Row>(sql: string, params?: unknown[]) => (await client.query(sql, params)).rows[0] as T | undefined,
    run: async (sql, params) => (await client.query(sql, params)).rowCount ?? 0,
  }
}

/** Settings shared by the server (@fastify/postgres) and the commands. */
export const poolOptions = (connectionString: string) => ({ connectionString, max: 10, statement_timeout: 10_000, connectionTimeoutMillis: 5_000 })

/** For the commands and the tests; the server goes through @fastify/postgres. */
export function connect(connectionString: string): Db {
  const pool = new pg.Pool(poolOptions(connectionString))
  pool.on('error', () => { /* a lost idle connection is replaced by the pool */ })
  // Without a listener, a disconnection during a transaction would stop the program. The running query itself fails normally.
  pool.on('connect', (client) => { client.on('error', () => {}) })
  return fromPool(pool, connectionString)
}

/** A connection runs only one query at a time: those started together wait for their turn. */
function inTurn(q: Queryable): Queryable {
  let last: Promise<unknown> = Promise.resolve()
  const queue = <T>(action: () => Promise<T>): Promise<T> => {
    const next = last.then(action)
    last = next.catch(() => {})
    return next
  }
  return {
    rows: (sql, params) => queue(() => q.rows(sql, params)),
    one: (sql, params) => queue(() => q.one(sql, params)),
    run: (sql, params) => queue(() => q.run(sql, params)),
  }
}

export function fromPool(pool: pg.Pool, connectionString: string): Db {
  const transaction = async <T>(fn: (q: Queryable) => Promise<T>, end: 'COMMIT' | 'ROLLBACK'): Promise<T> => {
    const client = await pool.connect()
    let broken = false
    try {
      await client.query('BEGIN')
      const result = await fn(inTurn(wrap(client)))
      await client.query(end)
      return result
    } catch (error) {
      // A connection whose rollback fails must not be reused: its transaction could still be open.
      await client.query('ROLLBACK').catch(() => { broken = true })
      throw error
    } finally {
      client.release(broken)
    }
  }
  return {
    ...wrap(pool),
    tx: (fn) => transaction(fn, 'COMMIT'),
    dryRun: (fn) => transaction(fn, 'ROLLBACK'),
    listen: (channel, on) => listen(connectionString, channel, on),
    close: () => pool.end(),
  }
}

const PING_MS = 20_000
const RETRY_MS = 2_000

function listen(connectionString: string, channel: string, on: { notify: () => void; state: (connected: boolean) => void }) {
  let client: pg.Client | undefined
  let timer: NodeJS.Timeout | undefined
  let stopped = false

  const lost = (failed: pg.Client) => {
    if (client !== failed) return
    client = undefined
    clearInterval(timer)
    on.state(false)
    failed.end().catch(() => {})
    if (!stopped) timer = setTimeout(open, RETRY_MS).unref()
  }
  function open() {
    const next = new pg.Client({ connectionString, connectionTimeoutMillis: 5_000, query_timeout: 5_000, keepAlive: true })
    client = next
    next.on('error', () => lost(next))
    next.on('end', () => lost(next))
    next.on('notification', on.notify)
    next.connect().then(() => next.query(`LISTEN ${channel}`)).then(() => {
      if (client !== next) return
      on.state(true)
      // A network failure can stay silent: without an answer, the connection is considered lost.
      timer = setInterval(() => { next.query('SELECT 1').catch(() => lost(next)) }, PING_MS).unref()
    }).catch(() => lost(next))
  }
  open()
  return async () => {
    stopped = true
    clearTimeout(timer)
    const current = client
    client = undefined
    on.state(false)
    await current?.end().catch(() => {})
  }
}
