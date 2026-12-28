import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PageCache } from '../../src/cache.ts'

let dir = ''
let cache: PageCache
const onError = vi.fn()
const create = (enabled = true) => { const c = new PageCache({ enabled, dir, onError }); c.setConnected(true); return c }
const files = () => readdir(dir, { recursive: true, withFileTypes: true }).then((all) => all.filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)))
beforeEach(async () => { onError.mockClear(); dir = await mkdtemp(join(tmpdir(), 'tercet-cache-')); cache = create() })
afterEach(async () => { await cache.close(); await rm(dir, { recursive: true, force: true }) })

describe('cache des pages', () => {
  it('garde une page dix minutes, dans un fichier', async () => {
    const { etag } = await cache.set('/', 'pagé', cache.generation, 0)
    expect(await cache.get('/', 1000)).toEqual({ body: 'pagé', etag })
    expect(await Promise.all((await files()).map((f) => readFile(f, 'utf8')))).toEqual(['pagé'])
    expect(await cache.get('/', 10 * 60_000)).toBeUndefined()
    await expect.poll(files).toEqual([])
  })
  it('ne garde pas une page rendue pendant une modification', async () => {
    const { generation } = cache
    cache.flush()
    expect((await cache.set('/', 'ancienne', generation)).body).toBe('ancienne')
    // Change while the file is being written.
    const writing = cache.set('/', 'ancienne', cache.generation)
    cache.flush()
    await writing
    expect(await cache.get('/')).toBeUndefined()
    await expect.poll(files).toEqual([])
  })
  it('ne rend pas une page lue pendant une modification', async () => {
    await cache.set('/', 'ancienne', cache.generation)
    const reading = cache.get('/')
    cache.flush()
    expect(await reading).toBeUndefined()
  })
  it('ne sert rien sans les annonces de PostgreSQL, ni désactivé', async () => {
    await cache.set('/', 'page', cache.generation)
    cache.setConnected(false)
    expect(await cache.get('/')).toBeUndefined()
    cache.setConnected(true)
    expect(await cache.get('/')).toBeUndefined()
    const off = create(false)
    await off.set('/', 'page', off.generation)
    expect(await off.get('/')).toBeUndefined()
  })
  it('reste borné et retire la page la moins consultée', async () => {
    for (let i = 0; i < 500; i++) await cache.set(`/${i}`, 'x', cache.generation)
    await cache.get('/0')
    await cache.set('/neuve', 'x', cache.generation)
    expect(cache.size).toBe(500)
    expect(await cache.get('/0')).toBeDefined()
    expect(await cache.get('/1')).toBeUndefined()
    await expect.poll(async () => (await files()).length).toBe(500)
    const big = 'x'.repeat(40 * 1024 * 1024)
    await cache.set('/a', big, cache.generation)
    await cache.set('/b', big, cache.generation)
    expect(await cache.get('/a')).toBeUndefined()
    expect(await cache.get('/b')).toBeDefined()
    // Hundreds of files and 80 MB: slow on a busy disk.
  }, 30_000)
  it('n’écrit jamais hors de son dossier et n’efface que lui', async () => {
    const other = join(dir, 'autre.txt')
    await writeFile(other, 'à garder')
    await cache.set('/../../../evasion', 'x', cache.generation)
    expect((await files()).filter((f) => f !== other).every((f) => f.startsWith(join(dir, 'tercet-pages')))).toBe(true)
    await cache.close()
    expect(await files()).toEqual([other])
  })
  it('efface au démarrage les pages laissées par un arrêt brutal', async () => {
    await cache.set('/', 'ancienne', cache.generation)
    const next = create()
    await next.open()
    expect(await files()).toEqual([])
    expect(await next.get('/')).toBeUndefined()
  })
  it('continue si un fichier a disparu ou si le disque refuse l’écriture, avec une seule alerte', async () => {
    await cache.set('/', 'page', cache.generation)
    await rm((await files())[0]!)
    expect(await cache.get('/')).toBeUndefined()
    expect(cache.size).toBe(0)
    expect(onError).not.toHaveBeenCalled()
    await writeFile(join(dir, 'plein'), '')
    const broken = new PageCache({ enabled: true, dir: join(dir, 'plein'), onError })
    broken.setConnected(true)
    for (const key of ['/', '/b']) expect((await broken.set(key, 'page', broken.generation)).body).toBe('page')
    expect(await broken.get('/')).toBeUndefined()
    expect(onError).toHaveBeenCalledTimes(1)
  })
})
