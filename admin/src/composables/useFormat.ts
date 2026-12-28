import { useI18n } from 'vue-i18n'

export function useFormat() {
  const { locale, t } = useI18n()
  return {
    date: (value: string | null) => (value ? new Intl.DateTimeFormat(locale.value === 'en' ? 'en-GB' : locale.value, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : t('common.never')),
    size: (bytes: number) => {
      const [value, unit] = bytes < 1e6 ? [bytes / 1000, 'kilobyte'] : [bytes / 1e6, 'megabyte']
      return new Intl.NumberFormat(locale.value, { style: 'unit', unit, maximumFractionDigits: value < 10 ? 1 : 0 }).format(value)
    },
  }
}
