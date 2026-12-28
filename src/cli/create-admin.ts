// Usage: npm run admin:create -- <username>   (the password is generated and shown only once)
import { randomBytes } from 'node:crypto'
import { requireDatabase } from '../database.ts'
import { hashPassword } from '../security/password.ts'
import { withDatabase } from './run.ts'

const username = process.argv[2]?.trim()
if (!username || username.length < 3) throw new Error('Usage : npm run admin:create -- <identifiant>')
await withDatabase(async (db) => {
  await requireDatabase(db)
  const password = randomBytes(15).toString('base64url')
  const row = await db.one(
    `INSERT INTO users (username, password_hash, role, must_change_password) VALUES ($1, $2, 'admin', true)
     ON CONFLICT (lower(username)) DO UPDATE SET password_hash = excluded.password_hash, role = 'admin', must_change_password = true
     RETURNING id`, [username, await hashPassword(password)])
  await db.run('DELETE FROM sessions WHERE user_id = $1', [row!.id])
  console.log(`Administrateur : ${username}\nMot de passe provisoire : ${password}\nIl devra être changé à la première connexion.`)
})
