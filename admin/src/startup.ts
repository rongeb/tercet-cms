import { readonly, shallowRef } from 'vue'
import { isNavigationFailure } from 'vue-router'
import { ApiError } from './api.ts'
import { router } from './router.ts'

/** Silent server, or a screen whose file no longer exists after a site update. */
type Failure = 'server' | 'screen'
const failure = shallowRef<Failure | null>(null)
let target = '/'

// Survives the reload, which avoids reloading endlessly.
const RELOADED = 'tercet-admin-reloaded'

/** Reads the interface's home page again, which knows the new file names. */
function load(path: string) {
  const { href } = router.resolve(path)
  // To the same address with an anchor, assign() would reload nothing.
  if (href.split('#')[0] === location.pathname + location.search) location.reload()
  else location.assign(href)
}

router.onError((error, to) => {
  target = to.fullPath
  if (error instanceof ApiError) { failure.value = 'server'; return }
  console.error(error)
  if (sessionStorage.getItem(RELOADED) === target) { failure.value = 'screen'; return }
  sessionStorage.setItem(RELOADED, target)
  load(target)
})
router.afterEach((_to, _from, stopped) => {
  failure.value = null
  if (!isNavigationFailure(stopped)) sessionStorage.removeItem(RELOADED)
})

export const startup = {
  failure: readonly(failure),
  async retry() {
    if (failure.value === 'screen') load(target)
    // A new failure goes through onError, which keeps the message displayed.
    else await router.replace(target).catch(() => {})
  },
}
