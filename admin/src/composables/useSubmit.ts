import { nextTick, readonly, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { ApiError } from '../api.ts'
import type { Errors } from '../types.ts'
import { useMessage } from './useMessage.ts'
import { useNotify } from './useNotify.ts'

/** Form submission: one at a time, errors per field, focus on the first rejected field. */
export function useSubmit() {
  const { t } = useI18n()
  const { text, report } = useMessage()
  const notify = useNotify()
  const busy = shallowRef(false)
  const errors = shallowRef<Errors>({})

  async function submit(action: () => Promise<unknown>): Promise<boolean> {
    if (busy.value) return false
    busy.value = true
    errors.value = {}
    try {
      await action()
      return true
    } catch (error) {
      if (!(error instanceof ApiError) || error.general) { report(error); return false }
      errors.value = error.errors
      await nextTick()
      const names = Object.keys(error.errors)
      // An error without a field on screen would otherwise be invisible.
      const orphans = names.filter((name) => !document.getElementById(name))
      notify.failure([t('common.fixErrors'), ...orphans.map((name) => text(error.errors[name]!))].join(' '))
      const first = names.map((name) => document.getElementById(name)).find(Boolean)
      const folded = first?.closest('details')
      if (folded) folded.open = true
      first?.focus()
      return false
    } finally { busy.value = false }
  }
  const errorOf = (name: string) => (errors.value[name] ? text(errors.value[name]) : '')
  return { busy: readonly(busy), submit, errorOf }
}
