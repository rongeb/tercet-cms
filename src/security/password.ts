import { hash, verify } from '@node-rs/argon2'
import { msg } from '../messages.ts'

// OWASP parameters for Argon2id (19 MiB, 2 passes). The library's default algorithm is Argon2id.
const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 }
export const MIN_PASSWORD_LENGTH = 12
export const MAX_PASSWORD_LENGTH = 128
const COMMON = ['lgvcmsadmin', 'motdepasse', 'password', 'azertyuiop', 'qwertyuiop', '123456789', 'administrateur']

export interface Credentials { password_hash: string | null }

export const hashPassword = (password: string) => hash(password, OPTIONS)

let decoy: Promise<string> | undefined

/** The computation is done even if the account does not exist or has no password, so that the response time does not reveal its existence. */
export async function checkPassword(account: Credentials | undefined, password: string): Promise<boolean> {
  if (password.length > MAX_PASSWORD_LENGTH) return false
  if (!account?.password_hash) {
    decoy ??= hashPassword('compte-inexistant')
    await verify(await decoy, password)
    return false
  }
  return verify(account.password_hash, password)
}

/** Returns the code of an error message, or undefined if the password is acceptable. */
export function passwordProblem(password: string, identity: string[] = []): string | undefined {
  if (password.length < MIN_PASSWORD_LENGTH) return msg('password.short', { min: MIN_PASSWORD_LENGTH })
  if (password.length > MAX_PASSWORD_LENGTH) return msg('password.long', { max: MAX_PASSWORD_LENGTH })
  const lower = password.toLowerCase()
  if (new Set(lower).size < 5 || COMMON.some((word) => lower.includes(word))) return msg('password.weak')
  if (identity.some((value) => value.length >= 4 && lower.includes(value.toLowerCase()))) return msg('password.identity')
  return undefined
}
