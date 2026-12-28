import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import type { TestProject } from 'vitest/node'

declare module 'vitest' { export interface ProvidedContext { postgres: string } }

/** Starts a disposable PostgreSQL; TEST_DATABASE_URL allows an existing server to be used ("postgres" database). */
export async function startPostgres(): Promise<{ url: string; stop: () => Promise<void> }> {
  if (process.env.TEST_DATABASE_URL) return { url: process.env.TEST_DATABASE_URL, stop: async () => {} }
  const port = await new Promise<number>((resolve) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address() as AddressInfo; s.close(() => resolve(p)) }) })
  const databaseDir = await mkdtemp(join(tmpdir(), 'tercet-pg-'))
  // The data is thrown away: without fsync, creating and deleting a database per test file no longer waits for the disk.
  const server = new EmbeddedPostgres({ databaseDir, user: 'test', password: 'test', port, persistent: false, postgresFlags: ['-c', 'io_method=sync', '-c', 'fsync=off', '-c', 'full_page_writes=off'], initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} })
  await server.initialise()
  await server.start()
  return { url: `postgres://test:test@127.0.0.1:${port}/postgres`, stop: async () => { await server.stop(); await rm(databaseDir, { recursive: true, force: true }) } }
}

export default async function setup(project: TestProject) {
  const { url, stop } = await startPostgres()
  project.provide('postgres', url)
  return stop
}
