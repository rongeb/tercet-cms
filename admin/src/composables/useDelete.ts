import { useI18n } from 'vue-i18n'
import { api } from '../api.ts'
import { useConfirm } from './useConfirm.ts'
import { useMessage } from './useMessage.ts'
import { useNotify } from './useNotify.ts'

/** Confirmation, deletion and report. Returns true if the item is deleted. */
export function useDelete() {
  const { t } = useI18n()
  const { confirm } = useConfirm()
  const { report } = useMessage()
  const notify = useNotify()
  return async (path: string, name: string, warning = '', text = t('deletion.text')): Promise<boolean> => {
    if (!(await confirm({ title: t('deletion.title', { name }), text, warning, accept: t('common.delete'), refuse: t('common.cancel'), danger: true }))) return false
    try {
      await api.remove(path)
      notify.success(t('deletion.done'))
      return true
    } catch (error) {
      report(error)
      return false
    }
  }
}
