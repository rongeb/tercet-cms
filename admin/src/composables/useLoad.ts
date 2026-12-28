import { onScopeDispose, shallowReadonly, shallowRef } from 'vue'
import { useMessage } from './useMessage.ts'

/** Loads the data of a screen. A response arriving after a more recent request is ignored. */
export function useLoad<T>(load: () => Promise<T>, onLoaded?: (data: T) => void) {
  const { describe } = useMessage()
  const data = shallowRef<T>()
  const error = shallowRef('')
  const loading = shallowRef(true)
  let current = 0
  async function reload() {
    const mine = ++current
    loading.value = true
    try {
      const result = await load()
      if (mine !== current) return
      data.value = result
      error.value = ''
      onLoaded?.(result)
    } catch (problem) {
      if (mine === current) error.value = describe(problem)
    } finally {
      if (mine === current) loading.value = false
    }
  }
  onScopeDispose(() => { current = -1 })
  void reload()
  return { data: shallowReadonly(data), error, loading: shallowReadonly(loading), reload }
}
