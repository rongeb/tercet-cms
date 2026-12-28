import { createI18n } from 'vue-i18n'
import en from '../../locales/en.json'
import fr from '../../locales/fr.json'
import type { Locale } from './types.ts'

export const LOCALES: Locale[] = ['en', 'fr']

export const i18n = createI18n({
  legacy: false, locale: 'en', fallbackLocale: 'en', messages: { en, fr },
  // In French, zero is singular: "0 résultat".
  pluralRules: { fr: (n: number, forms: number) => (forms > 1 && n >= 2 ? 1 : 0) },
})

export function applyLocale(locale: Locale) {
  i18n.global.locale.value = locale
  document.documentElement.lang = locale
}
