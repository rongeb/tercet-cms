import { computed, readonly, shallowRef } from 'vue'
import { api, changePassword as sendPassword, loadSession, signIn } from './api.ts'
import { LOCALES, applyLocale, i18n } from './i18n.ts'
import type { Locale, SessionInfo, User } from './types.ts'

const user = shallowRef<User | null>(null)
const providers = shallowRef<string[]>([])
let loading: Promise<void> | undefined

// Language chosen on the login page, before the account is known. No personal data.
const REMEMBERED = 'tercet-admin-locale'
const remembered = () => LOCALES.find((l) => l === localStorage.getItem(REMEMBERED))

function apply(info: SessionInfo) {
  user.value = info.user
  providers.value = info.providers ?? []
  applyLocale(info.user?.locale ?? remembered() ?? info.defaultLocale)
}

/** Signed-in account, shared by the whole interface. The server checks the rights on every call. */
export const session = {
  user: readonly(user),
  /** Google, Microsoft: only those enabled on the server. */
  providers: readonly(providers),
  isAdmin: computed(() => user.value?.role === 'admin'),
  ready() {
    loading ??= loadSession().then(apply).catch((error) => {
      loading = undefined
      // The failure message is displayed in the language already chosen.
      const locale = remembered()
      if (locale && !user.value) applyLocale(locale)
      throw error
    })
    return loading
  },
  async login(username: string, password: string) { apply(await signIn(username, password)) },
  async logout() {
    await api.post('/logout')
    user.value = null
    // A fresh anonymous session provides the token for the next login.
    loading = undefined
  },
  /** The server no longer recognises the session. */
  forget() { user.value = null; loading = undefined },
  async changePassword(body: { current: string; password: string; confirm: string }) { apply(await sendPassword(body)) },
  async setLocale(locale: Locale) {
    if (user.value) {
      await api.put('/account/locale', { locale })
      user.value = { ...user.value, locale }
    }
    localStorage.setItem(REMEMBERED, locale)
    applyLocale(locale)
  },
  locale: computed(() => i18n.global.locale.value as Locale),
}
