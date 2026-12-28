import { onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { session } from '../session.ts'
import { useConfirm } from './useConfirm.ts'

/** Warns before leaving a modified form. `current` returns the entered state. */
export function useUnsaved(current: () => unknown) {
  const { t } = useI18n()
  const { confirm } = useConfirm()
  let saved: string | undefined
  const snapshot = () => JSON.stringify(current())
  const isDirty = () => saved !== undefined && snapshot() !== saved
  const onUnload = (event: BeforeUnloadEvent) => { if (isDirty()) event.preventDefault() }

  onMounted(() => window.addEventListener('beforeunload', onUnload))
  onBeforeUnmount(() => window.removeEventListener('beforeunload', onUnload))
  const mayLeave = async () => {
    // Session lost: keeping the person here would not let them save.
    if (!session.user.value || !isDirty()) return true
    const accepted = await confirm({ title: t('unsaved.title'), text: t('unsaved.text'), accept: t('unsaved.leave'), refuse: t('unsaved.stay'), danger: true })
    // Loss accepted: the browser must not ask again.
    if (accepted) saved = undefined
    return accepted
  }
  onBeforeRouteLeave(mayLeave)
  // Same screen, other item. A simple anchor within the page loses nothing.
  onBeforeRouteUpdate((to, from) => to.path === from.path && JSON.stringify(to.query) === JSON.stringify(from.query) ? true : mayLeave())
  return { markSaved: () => { saved = snapshot() }, isDirty }
}
