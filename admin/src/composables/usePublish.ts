import { useI18n } from 'vue-i18n'
import { api } from '../api.ts'
import type { PageRow } from '../types.ts'
import { useConfirm } from './useConfirm.ts'
import { useNotify } from './useNotify.ts'
import { useSubmit } from './useSubmit.ts'

type Target = Pick<PageRow, 'id' | 'title'>
interface Result { published: boolean; linked: Target[] }

/** Puts a page online. Each action returns true if it took place. */
export function usePublish() {
  const { t } = useI18n()
  const { confirm } = useConfirm()
  const { busy, submit } = useSubmit()
  const notify = useNotify()

  async function publish(page: Target): Promise<boolean> {
    let linked: Target[] = []
    for (;;) {
      let result: Result | undefined
      if (!(await submit(async () => { result = await api.put<Result>(`/publishing/${page.id}`, { with: linked.map((p) => p.id) }) }))) return false
      if (result!.published) break
      // The server never publishes another page without consent; the list may grow if someone is working at the same time.
      linked = [...linked, ...result!.linked]
      if (!(await confirm({ title: t('publishing.linkedTitle', { name: page.title }), text: t('publishing.linkedText', { list: linked.map((p) => p.title).join(', ') }), accept: t('publishing.publishAll'), refuse: t('common.cancel') }))) return false
    }
    notify.success(t('publishing.published', { name: [page, ...linked].map((p) => p.title).join(', ') }))
    return true
  }
  async function unpublish(page: Target): Promise<boolean> {
    if (!(await confirm({ title: t('publishing.unpublishTitle', { name: page.title }), text: t('publishing.unpublishText'), accept: t('publishing.unpublish'), refuse: t('common.cancel'), danger: true }))) return false
    if (!(await submit(() => api.remove(`/publishing/${page.id}`)))) return false
    notify.success(t('publishing.unpublished', { name: page.title }))
    return true
  }
  return { busy, publish, unpublish }
}
