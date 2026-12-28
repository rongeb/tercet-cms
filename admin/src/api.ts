import type { Errors, Message, SessionInfo } from './types.ts'

/** Refusal by the server: a general message, or one message per field. */
export class ApiError extends Error {
  readonly status: number
  readonly general: Message | null
  readonly errors: Errors
  constructor(status: number, body: { error?: Message; errors?: Errors }) {
    super(body.error?.code ?? 'invalid')
    this.status = status
    this.general = body.error ?? null
    this.errors = body.errors ?? {}
  }
}

// Kept in memory only: the session cookie itself cannot be read by JavaScript.
let csrf = ''
let whenSignedOut = () => {}
export const onSignedOut = (action: () => void) => { whenSignedOut = action }

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { accept: 'application/json' }
  if (method !== 'GET') headers['x-csrf-token'] = csrf
  const form = body instanceof FormData
  if (body !== undefined && !form) headers['content-type'] = 'application/json'
  try {
    return await fetch(`/admin/api${path}`, { method, headers, body: form ? body : body === undefined ? null : JSON.stringify(body), credentials: 'same-origin' })
  } catch {
    throw new ApiError(0, { error: { code: 'network' } })
  }
}

async function call<T>(method: string, path: string, body?: unknown, retry = true): Promise<T> {
  const response = await send(method, path, body)
  const data = await response.json().catch(() => ({ error: { code: 'server' } }))
  if (response.ok) return data as T
  // Expired token (page left open): a new token is requested, then the action is replayed once.
  if (response.status === 403 && data.error?.code === 'csrf' && retry) {
    await loadSession()
    return call(method, path, body, false)
  }
  if (response.status === 401 && data.error?.code === 'unauthenticated') whenSignedOut()
  throw new ApiError(response.status, data)
}

const keepToken = (info: SessionInfo) => { csrf = info.csrf; return info }
export const loadSession = () => call<SessionInfo>('GET', '/session').then(keepToken)
export const signIn = (username: string, password: string) => call<SessionInfo>('POST', '/login', { username, password }).then(keepToken)
export const changePassword = (body: { current: string; password: string; confirm: string }) => call<SessionInfo>('PUT', '/account/password', body).then(keepToken)

/** Sends values through a real form: the response, a full page, is displayed in the tab named `target`. */
export function openPage(path: string, values: Record<string, unknown>, target: string) {
  const form = document.createElement('form')
  form.method = 'post'
  form.action = `/admin${path}`
  form.target = target
  form.hidden = true
  const add = (name: string, value: string) => {
    // A text area keeps line breaks, which a simple field would remove.
    const field = document.createElement('textarea')
    field.name = name
    field.value = value
    form.append(field)
  }
  add('_csrf', csrf)
  for (const [name, value] of Object.entries(values)) if (value !== false) add(name, value === true ? '1' : String(value ?? ''))
  document.body.append(form)
  form.submit()
  form.remove()
}

export const api = {
  get: <T>(path: string) => call<T>('GET', path),
  post: <T = unknown>(path: string, body?: unknown) => call<T>('POST', path, body),
  put: <T = unknown>(path: string, body: unknown) => call<T>('PUT', path, body),
  remove: <T = unknown>(path: string) => call<T>('DELETE', path),
}
