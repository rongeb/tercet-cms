import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const MAX_PAGES = 500
const MAX_BYTES = 64 * 1024 * 1024
const TTL_MS = 10 * 60_000

export interface CachedPage { body: string; etag: string }
interface Entry { file: string; etag: string; size: number; expires: number }
interface Options { enabled: boolean; dir: string; onError?: (error: unknown) => void }

/**
 * HTML of the public pages, one file per page. Any change empties everything: a page also depends
 * on the menus, the settings and the other pages, and rendering it again costs little.
 *
 * Each version of the site has its own folder: switching versions is enough to stop serving anything old.
 * Only the index is in memory. A file enters it only once fully written: it is never read half-way.
 */
export class PageCache {
  readonly enabled: boolean
  /** False as long as the server does not receive PostgreSQL's change notifications. */
  connected = false
  /** The only folder the cache deletes: CACHE_DIR may contain other things. */
  readonly #root: string
  readonly #onError: (error: unknown) => void
  readonly #entries = new Map<string, Entry>()
  readonly #cleaning = new Set<Promise<void>>()
  #generation = 0
  #bytes = 0
  #written = 0
  #failing = false

  constructor({ enabled, dir, onError = () => {} }: Options) {
    this.enabled = enabled
    this.#root = join(dir, 'tercet-pages')
    this.#onError = onError
  }

  get size() { return this.#entries.size }
  /** To be read before loading a page's data, then handed back to set(). */
  get generation() { return this.#generation }

  /** The site may have changed while the server was stopped: earlier pages are deleted. */
  async open() { if (this.enabled) await this.#remove(this.#root) }
  async close() {
    this.connected = false
    this.flush()
    await Promise.all(this.#cleaning)
    await this.open()
  }

  async get(key: string, now = Date.now()): Promise<CachedPage | undefined> {
    if (!this.enabled || !this.connected) return undefined
    const entry = this.#entries.get(key)
    if (!entry) return undefined
    if (entry.expires <= now) { this.#drop(key, entry); return undefined }
    // Moved back to the end of the list: the least viewed page goes first.
    this.#entries.delete(key)
    this.#entries.set(key, entry)
    const generation = this.#generation
    try {
      const body = await readFile(entry.file, 'utf8')
      // The site may have changed during the read.
      return generation === this.#generation ? { body, etag: entry.etag } : undefined
    } catch (error) {
      if (this.#entries.get(key) === entry) this.#drop(key, entry)
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.#onError(error)
      return undefined
    }
  }

  /** A page whose rendering started before a change is returned to the visitor, but not kept. */
  async set(key: string, body: string, generation: number, now = Date.now()): Promise<CachedPage> {
    // Weak ("W/"): the same page may be sent compressed or not.
    const page = { body, etag: `W/"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"` }
    if (!this.enabled || !this.connected || generation !== this.#generation) return page
    const dir = join(this.#root, String(generation))
    // The requested address only enters the name as a hash: it cannot point to another folder.
    const file = join(dir, `${createHash('sha256').update(key).digest('hex')}-${++this.#written}.html`)
    try {
      await mkdir(dir, { recursive: true })
      await writeFile(file, body)
      this.#failing = false
    } catch (error) {
      // Reported once per failure: otherwise a full disk would flood the log.
      if (!this.#failing) this.#onError(error)
      this.#failing = true
      this.#clean(file)
      return page
    }
    if (generation !== this.#generation) { this.#clean(dir); return page }
    const old = this.#entries.get(key)
    if (old) this.#drop(key, old)
    const entry = { file, etag: page.etag, size: Buffer.byteLength(body), expires: now + TTL_MS }
    this.#entries.set(key, entry)
    this.#bytes += entry.size
    for (const [oldest, value] of this.#entries) {
      if (this.#entries.size <= MAX_PAGES && this.#bytes <= MAX_BYTES) break
      this.#drop(oldest, value)
    }
    return page
  }

  flush() {
    const old = this.#generation++
    if (!this.#entries.size) return
    this.#entries.clear()
    this.#bytes = 0
    this.#clean(join(this.#root, String(old)))
  }

  /** Notifications may have been missed during a disconnection: the cache starts from scratch. */
  setConnected(connected: boolean) {
    this.connected = connected
    this.flush()
  }

  #drop(key: string, entry: Entry) {
    this.#entries.delete(key)
    this.#bytes -= entry.size
    this.#clean(entry.file)
  }
  #clean(path: string) {
    const done = this.#remove(path).finally(() => this.#cleaning.delete(done))
    this.#cleaning.add(done)
  }
  /** A file still being read cannot be deleted on Windows: a few attempts, then the next start takes care of it. */
  #remove(path: string) { return rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch((error) => this.#onError(error)) }
}
