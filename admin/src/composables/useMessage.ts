import { useI18n } from 'vue-i18n'
import { ApiError } from '../api.ts'
import type { Message } from '../types.ts'
import { useNotify } from './useNotify.ts'

/** Translates the codes sent by the server. */
export function useMessage() {
  const { t, te } = useI18n()
  const notify = useNotify()
  const text = (message: Message) => {
    const key = `errors.${message.code}`
    return te(key, 'en') ? t(key, message.params ?? {}) : t('errors.invalid')
  }
  const describe = (error: unknown): string => {
    if (!(error instanceof ApiError)) { console.error(error); return t('errors.server') }
    if (error.general) return text(error.general)
    return [...new Set(Object.values(error.errors).map(text))].join(' ')
  }
  return { text, describe, report: (error: unknown) => notify.failure(describe(error)) }
}
