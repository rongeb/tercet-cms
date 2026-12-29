import { mkdir } from 'node:fs/promises'
import closeWithGrace from 'close-with-grace'
import { buildApp } from './app.ts'
import { loadConfig } from './config.ts'
import { mailWarning } from './mailer.ts'
import { requireDatabase } from './database.ts'
import { filesDir, memberDir } from './security/uploads.ts'

const STOP_MS = 10_000

const config = loadConfig()
const app = await buildApp({ config })
// Signal or unexpected error: requests in progress finish, but none can delay the shutdown beyond STOP_MS.
closeWithGrace({ delay: STOP_MS, logger: app.log }, async ({ err }) => {
  if (err) app.log.error({ err }, 'shutting down after an unexpected error')
  await app.close()
})

try {
  await requireDatabase(app.db)
  await Promise.all([filesDir(config.STORAGE_DIR), memberDir(config.STORAGE_DIR)].map((dir) => mkdir(dir, { recursive: true })))
  const warning = mailWarning(config)
  if (warning) app.log.warn(warning)
  await app.listen({ host: config.HOST, port: config.PORT })
} catch (error) {
  app.log.fatal({ err: error }, 'startup failed')
  await app.close()
  process.exit(1)
}
