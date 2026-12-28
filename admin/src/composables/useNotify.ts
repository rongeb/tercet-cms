import { readonly, shallowRef } from 'vue'

export interface Notice { id: number; kind: 'success' | 'danger'; text: string }
const notices = shallowRef<Notice[]>([])
let next = 1

const dismiss = (id: number) => { notices.value = notices.value.filter((n) => n.id !== id) }
function push(kind: Notice['kind'], text: string) {
  const id = next++
  notices.value = [...notices.value.slice(-3), { id, kind, text }]
  // An error stays displayed until it is closed: it calls for an action.
  if (kind === 'success') setTimeout(dismiss, 6000, id)
}

export const useNotify = () => ({ notices: readonly(notices), dismiss, success: (text: string) => push('success', text), failure: (text: string) => push('danger', text) })
