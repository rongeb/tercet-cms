import { ConnectionError, databaseUrl, explainConnection } from '../database.ts'
import { connect, type Db } from '../db.ts'

/** Runs a command on the DATABASE_URL database. A connection problem gives a message, without a stack trace. */
export async function withDatabase(work: (db: Db) => Promise<void>, before?: (url: string) => Promise<void>): Promise<void> {
  let url: string | undefined
  try {
    url = databaseUrl(process.env.DATABASE_URL)
    await before?.(url)
    const db = connect(url)
    try { await work(db) } finally { await db.close() }
  } catch (error) {
    const known = url ? explainConnection(error, url) : error
    if (!(known instanceof ConnectionError)) throw known
    console.error(`Échec : ${known.message}`)
    process.exitCode = 1
  }
}
