import { enableAutoUnmount, flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { afterEach, expect, vi } from 'vitest'
import { defineComponent, type Component } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useConfirm } from '../../admin/src/composables/useConfirm.ts'
import { useNotify } from '../../admin/src/composables/useNotify.ts'
import { applyLocale, i18n } from '../../admin/src/i18n.ts'
import { session } from '../../admin/src/session.ts'
import type { User } from '../../admin/src/types.ts'

type Options = { props?: Record<string, unknown>; slots?: Record<string, unknown>; plugins?: unknown[] }
type Found = Pick<VueWrapper, 'findAll'>

let unexpected: string[] = []

// Declared before the automatic unmount: vitest runs these hooks in reverse order, so the components leave first.
afterEach(() => {
  const { notices, dismiss } = useNotify()
  for (const n of [...notices.value]) dismiss(n.id)
  useConfirm().reply(false)
  document.body.replaceChildren()
  localStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  applyLocale('en')
  const calls = unexpected
  unexpected = []
  expect(calls, 'appels non prévus par le test').toEqual([])
})
enableAutoUnmount(afterEach)

/** A Vue warning (missing prop, unknown component…) is a defect: the test fails. */
const warnHandler = (message: string) => { throw new Error(`Avertissement de Vue : ${message}`) }

/** Mounts in the document, so that the focus works. A `modelValue` follows the changes, as with v-model. */
export function render(component: Component, { props = {}, slots = {}, plugins = [] }: Options = {}): VueWrapper {
  const wrapper: VueWrapper = mount(component as never, {
    attachTo: document.body,
    props: { ...props, ...('modelValue' in props && { 'onUpdate:modelValue': (modelValue: unknown) => wrapper.setProps({ modelValue } as never) }) },
    slots,
    global: { plugins: [i18n, ...plugins], config: { warnHandler } },
  } as never)
  return wrapper
}

/** A composable needs a component: language, life cycle, router. */
export function withSetup<T>(run: () => T, plugins: unknown[] = []): { result: T; unmount: () => void } {
  let result!: T
  const wrapper = render(defineComponent({ setup() { result = run(); return () => null } }), { plugins })
  return { result, unmount: () => wrapper.unmount() }
}

/** Button or link, by the name announced to the person. */
export function named(root: Found, name: string): DOMWrapper<Element> {
  const found = root.findAll('button, a').filter((e) => (e.attributes('aria-label') ?? e.text()) === name)
  expect(found.length, `éléments nommés « ${name} »`).toBe(1)
  return found[0]!
}

export const noticeTexts = () => useNotify().notices.value.map((n) => [n.kind, n.text])

export const later = <T>() => {
  let resolve!: (v: T) => void, reject!: (e: unknown) => void
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b })
  return { promise, resolve, reject }
}

/** Refusal by the server, as an answer of `server`. */
export const refusal = (status: number, code: string) => Response.json({ error: { code } }, { status })

/** Simulated network, the only thing replaced: "GET /files" → JSON body, refusal, or function of the body sent. */
export function server(routes: Record<string, unknown>) {
  const calls: [route: string, body?: unknown][] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const route = `${init.method} ${url.replace('/admin/api', '')}`
    const body = typeof init.body === 'string' ? JSON.parse(init.body) as unknown : undefined
    calls.push(body === undefined ? [route] : [route, body])
    if (!(route in routes)) { unexpected.push(route); return refusal(404, 'notFound') }
    const planned = routes[route]
    const answer: unknown = typeof planned === 'function' ? await planned(body) : planned
    return answer instanceof Response ? answer.clone() : Response.json(answer)
  })
  return calls
}

export async function signIn(user: Partial<User> | null = {}, providers: string[] = []) {
  server({ 'GET /session': { user: user && { id: 1, username: 'ada', role: 'user', locale: null, mustChangePassword: false, hasPassword: true, ...user }, csrf: 'x', defaultLocale: 'en', providers } })
  session.forget()
  await session.ready()
}

/** Router without the real screens. */
export async function routerAt(path: string) {
  const screen = { render: () => null }
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/login', name: 'login', component: screen }, { path: '/search', name: 'search', component: screen }, { path: '/:rest(.*)*', component: screen }] })
  await router.push(path)
  return router
}

export { flushPromises }
