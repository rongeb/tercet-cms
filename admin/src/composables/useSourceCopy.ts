import { shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api.ts'
import type { ResourceData, Row } from '../types.ts'
import { useConfirm } from './useConfirm.ts'
import { useMessage } from './useMessage.ts'

/** What locates the link, and is therefore not taken from the original. */
const OWN = ['type', 'source_id', 'section_id', 'position']

/** "Link" content: choosing the original copies its fields, which can then be customised. */
export function useSourceCopy(values: Row) {
  const { t } = useI18n()
  const { confirm } = useConfirm()
  const { report } = useMessage()
  /** Address of the original, to use in a hand-written link. */
  const sourceUrl = shallowRef('')
  let copied: Row = {}
  let current = 0

  /** Called when the form has just been filled by the server. */
  function loaded(data: ResourceData, fresh: boolean) {
    sourceUrl.value = data.sourceUrl ?? ''
    copied = fresh ? data.values : {}
  }
  async function choose(id: unknown) {
    const mine = ++current
    let data: ResourceData
    try { data = await api.get<ResourceData>(`/contents/new?type=link&source_id=${encodeURIComponent(String(id))}`) } catch (problem) { report(problem); return }
    // Another original has been chosen in the meantime.
    if (mine !== current) return
    const names = Object.keys(data.values).filter((name) => !OWN.includes(name))
    const typed = names.some((name) => values[name] && values[name] !== copied[name])
    values.source_id = id
    sourceUrl.value = data.sourceUrl ?? ''
    if (typed && !(await confirm({ title: t('contents.copyTitle'), text: t('contents.copyText'), accept: t('contents.copyAccept'), refuse: t('contents.copyRefuse') }))) return
    if (mine !== current) return
    for (const name of names) values[name] = data.values[name]
    copied = data.values
  }
  return { sourceUrl, loaded, choose }
}
