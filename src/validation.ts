import { Type, type Static, type TSchema } from 'typebox'
import { Compile } from 'typebox/compile'
import { msg } from './messages.ts'

export type Checked<T> = { value: T } | { error: string }
/** Rule of a field: cleans the value received, checks it, then returns the value to save or a message code. */
export interface Rule<T = unknown> { check(raw: unknown): Checked<T> }
export type Values<R extends Record<string, Rule>> = { [K in keyof R]: R[K] extends Rule<infer T> ? T : never }

export interface Problem { keyword: string; params: { limit?: number | bigint }; message: string }
interface Options<S extends TSchema, T> {
  /** Before the check. Receives anything: the request has not been checked yet. */
  clean?: (raw: unknown) => unknown
  /** After the check. */
  then?: (value: Static<S>) => T
  /** Last check, on the final value. */
  test?: (value: T) => boolean
  /** Single message, or one depending on the constraint that failed. */
  error?: string | ((problem: Problem) => string)
}

export function rule<S extends TSchema, T = Static<S>>(schema: S, { clean, then, test, error = standard }: Options<S, T> = {}): Rule<T> {
  const validator = Compile(schema)
  const refuse = (problem: Problem) => ({ error: typeof error === 'string' ? error : error(problem) })
  return {
    check(raw) {
      const cleaned = clean ? clean(raw) : raw
      if (!validator.Check(cleaned)) return refuse((validator.Errors(cleaned) as unknown as Problem[])[0]!)
      const value = (then ? then(cleaned as Static<S>) : cleaned) as T
      return test && !test(value) ? refuse({ keyword: 'test', params: {}, message: 'invalid' }) : { value }
    },
  }
}

/** Message code matching the constraint that failed. */
export function standard({ keyword, params }: Problem): string {
  const limit = Number(params.limit)
  switch (keyword) {
    case 'maxLength': return msg('max', { max: limit })
    case 'minLength': return limit === 1 ? msg('required') : msg('min', { min: limit })
    case 'maxItems': return msg('tooMany', { max: limit })
    case 'const': case 'enum': case 'anyOf': return msg('choice')
    default: return msg('invalid')
  }
}

/** Checks each field. Unexpected fields are ignored. */
export function checkAll<R extends Record<string, Rule>>(rules: R, body: Record<string, unknown>): { ok: true; values: Values<R> } | { ok: false; errors: Record<string, string> } {
  const values: Record<string, unknown> = {}
  const errors: Record<string, string> = {}
  for (const [name, field] of Object.entries(rules)) {
    const result = field.check(body[name])
    if ('error' in result) errors[name] = result.error
    else values[name] = result.value
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, values: values as Values<R> }
}

export const oneOf = <const V extends readonly string[]>(values: V) => Type.Unsafe<V[number]>(Type.Enum([...values]))

// --- Cleaning. A value of another type goes through as is: the schema is what rejects it. ---
const ifText = (change: (text: string) => unknown) => (raw: unknown) => (typeof raw === 'string' ? change(raw) : raw ?? '')
export const trimmed = ifText((v) => v.trim())
export const collapsed = ifText((v) => v.replace(/\s+/g, ' ').trim())
/** A form field is text; when empty, it is worth 0. */
export const numeric = ifText((v) => Number(v))

// --- Shared rules ---
export const text = (max: number, min = 0) => rule(Type.String({ minLength: min, maxLength: max }), { clean: collapsed })

// Same shape as before the move to TypeBox: the standard "email" format also accepts "a@b".
const EMAIL = "^(?!\\.)(?!.*\\.\\.)[A-Za-z0-9_'+\\-.]*[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\\.)+[A-Za-z]{2,}$"
export const email = rule(Type.String({ maxLength: 254, pattern: EMAIL }), { clean: trimmed, error: (p) => (p.keyword === 'pattern' ? msg('email') : standard(p)) })

/** Local path or http(s) address: excludes javascript:, data: and addresses without a protocol. */
export const urlOrPath = rule(Type.String({ maxLength: 512, pattern: `^$|^/(?!/)[^\\s"'<>\\\\]*$|^https?://[^\\s"'<>\\\\]+$` }),
  { clean: trimmed, error: (p) => (p.keyword === 'pattern' ? msg('urlOrPath') : standard(p)) })
