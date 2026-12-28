// Local PostgreSQL for development, with nothing to install. Do not use in production.
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import { ROOT } from '../config.ts'

const databaseDir = resolve(ROOT, '.dev-db')
const server = new EmbeddedPostgres({ databaseDir, user: 'tercet', password: 'tercet', port: 5433, persistent: true, postgresFlags: ['-c', 'io_method=sync'], initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {} })
const fresh = !existsSync(resolve(databaseDir, 'PG_VERSION'))
if (fresh) await server.initialise()
await server.start()
if (fresh) await server.createDatabase('tercet')
console.log('PostgreSQL prêt : postgres://tercet:tercet@127.0.0.1:5433/tercet (Ctrl+C pour arrêter)')
process.once('SIGINT', () => { server.stop().then(() => process.exit(0)) })
