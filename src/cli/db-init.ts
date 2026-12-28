// Usage: npm run db:init   (creates the DATABASE_URL database if missing, its tables and the site data)
import { cp } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ROOT } from '../config.ts'
import { DATABASE_DIR, checkConnection, createDatabase, initDatabase } from '../database.ts'
import { filesDir } from '../security/uploads.ts'
import { withDatabase } from './run.ts'

await withDatabase(async (db) => {
  console.log(`Connexion réussie : ${await checkConnection(db)}`)
  if (await initDatabase(db)) {
    // A file that already exists is never replaced.
    await cp(resolve(DATABASE_DIR, 'filesbank'), filesDir(process.env.STORAGE_DIR || resolve(ROOT, 'storage')), { recursive: true, force: false })
    console.log('Tables et données du site créées. Étape suivante : npm run admin:create -- <identifiant>')
  } else console.log("La base est déjà initialisée : rien n'a été modifié")
}, async (url) => { if (await createDatabase(url)) console.log('Base créée') })
