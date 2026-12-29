import type { Db } from '../db.ts'
import { sha256 } from './tokens.ts'

export const IDLE_MS = 30 * 60_000
export const ABSOLUTE_MS = 12 * 3600_000

type Callback = (error?: any, session?: any) => void
const META = '__fastifySessionMetadata'

const missing = () => Object.assign(new Error('The session no longer exists or has changed'), { code: 'ENOENT' })

function columns(session: any) {
  const started = Number(session.startedAt ?? Date.now())
  const expires = new Date(Math.min(Date.now() + IDLE_MS, started + ABSOLUTE_MS))
  return [JSON.stringify(session), session.userId ?? null, session.memberId ?? null, expires]
}

/**
 * Sessions in PostgreSQL. Only the hash of the identifier is stored:
 * a leak of the database does not allow a session to be taken over.
 */
export class PgSessionStore {
  readonly db: Db
  constructor(db: Db) { this.db = db }

  get(id: string, callback: Callback): void {
    this.db.one('SELECT data FROM sessions WHERE sid_hash = $1 AND expires_at > now()', [sha256(id)])
      .then((row) => callback(null, row?.data ?? null), (error) => callback(error))
  }

  /** Called only for a new session: a plain INSERT cannot overwrite an existing session. */
  set(id: string, session: any, callback: Callback): void {
    this.db.run('INSERT INTO sessions (sid_hash, data, user_id, member_id, expires_at) VALUES ($1, $2, $3, $4, $5)',
      [sha256(id), ...columns(session)]).then(() => callback(), (error) => callback(error))
  }

  /**
   * Atomic replacement: a single UPDATE statement compares the generation and writes.
   * A request still in progress can therefore neither recreate a destroyed session nor overwrite a renewed one.
   */
  compareAndSet(id: string, expectedGeneration: string, session: any, callback: Callback): void {
    this.db.run(
      `UPDATE sessions SET data = $2, user_id = $3, member_id = $4, expires_at = $5
       WHERE sid_hash = $1 AND expires_at > now() AND coalesce(data->'${META}'->>'generation', $6) = $7`,
      [sha256(id), ...columns(session), id, expectedGeneration],
    ).then((count) => callback(count === 1 ? undefined : missing()), (error) => callback(error))
  }

  destroy(id: string, callback: Callback): void {
    this.db.run('DELETE FROM sessions WHERE sid_hash = $1', [sha256(id)]).then(() => callback(), (error) => callback(error))
  }

  purge(): Promise<number> {
    return this.db.run('DELETE FROM sessions WHERE expires_at < now()')
  }
}
