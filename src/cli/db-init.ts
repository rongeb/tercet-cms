// Usage: npm run db:init   (creates the DATABASE_URL database if missing, its tables and the site data)
import { cp } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ROOT } from '../config.ts'
import { DATABASE_DIR, checkConnection, createDatabase, initDatabase } from '../database.ts'
import { filesDir } from '../security/uploads.ts'
import { withDatabase } from './run.ts'

await withDatabase(async (db) => {
  console.log(`Connected: ${await checkConnection(db)}`)
  if (await initDatabase(db)) {
    // A file that already exists is never replaced.
    await cp(resolve(DATABASE_DIR, 'filesbank'), filesDir(process.env.STORAGE_DIR || resolve(ROOT, 'storage')), { recursive: true, force: false })
    console.log('Tables and site data created. Next step: npm run admin:create -- <username>')
  } else console.log('The database is already initialised: nothing has been changed')
}, async (url) => { if (await createDatabase(url)) console.log('Database created') })
