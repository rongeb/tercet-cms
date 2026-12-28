import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export const randomToken = () => randomBytes(32).toString('base64url')
export const sha256 = (value: string) => createHash('sha256').update(value).digest()

const mac = (secret: string, value: string) => createHmac('sha256', secret).update(`form:${value}`).digest('base64url')

/** Timestamped token of the public forms: avoids creating a session in the database for every visitor. */
export function issueFormToken(secret: string, now = Date.now()): string {
  return `${now}.${mac(secret, String(now))}`
}

export function checkFormToken(secret: string, token: string, minAgeMs: number, now = Date.now()): boolean {
  const [issued = '', signature = ''] = token.split('.')
  const expected = Buffer.from(mac(secret, issued))
  const given = Buffer.from(signature)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false
  const age = now - Number(issued)
  return age >= minAgeMs && age <= 4 * 3600_000
}
