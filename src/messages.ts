import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ROOT } from './root.ts'

export type Params = Record<string, string | number>
export interface Message { code: string; params?: Params }

/**
 * The server produces codes, the interface translates them (locales/*.json, "errors" section).
 * Error and the rules of validation.ts only carry a text: code and parameters are combined in it.
 */
export const msg = (code: string, params?: Params): string => (params ? `${code}|${JSON.stringify(params)}` : code)

const CODE = /^([a-z][\w.]*)(?:\|(\{.*\}))?$/s
export function parseMessage(text: string): Message {
  const match = CODE.exec(text)
  // A text that is not a code (internal message of a library) is not shown as is.
  if (!match) return { code: 'invalid' }
  return match[2] ? { code: match[1]!, params: JSON.parse(match[2]) as Params } : { code: match[1]! }
}

type Tree = { [key: string]: Tree | string }
const LOCALE = JSON.parse(readFileSync(resolve(ROOT, 'locales/fr.json'), 'utf8')) as Tree
const FR = LOCALE.errors as Tree

/** French text of a message, for the extranet and the public site, which remain in French. */
export function french(text: string): string {
  const match = CODE.exec(text)
  const found = match && match[1]!.split('.').reduce<Tree | string | undefined>((node, key) => (typeof node === 'object' ? node[key] : undefined), FR)
  if (typeof found !== 'string') return text
  const params = match![2] ? (JSON.parse(match![2]) as Params) : {}
  return found.replace(/\{(\w+)\}/g, (all, key: string) => String(params[key] ?? all))
}
export const frenchLabel = (path: string): string => {
  const found = path.split('.').reduce<Tree | string | undefined>((node, key) => (typeof node === 'object' ? node[key] : undefined), LOCALE)
  return typeof found === 'string' ? found : path
}
export const frenchAll = (errors: Record<string, string>) => Object.fromEntries(Object.entries(errors).map(([field, text]) => [field, french(text)]))
