<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { LOCALES } from '../i18n.ts'
import { refreshTitle } from '../router.ts'
import { session } from '../session.ts'
import type { Locale } from '../types.ts'

defineProps<{ id: string }>()
const emit = defineEmits<{ changed: []; failed: [error: unknown] }>()
const { t } = useI18n()

async function change(event: Event) {
  try {
    await session.setLocale((event.target as HTMLSelectElement).value as Locale)
    refreshTitle()
    emit('changed')
  } catch (error) { emit('failed', error) }
}
</script>

<template>
  <select :id="id" class="form-select" :value="session.locale.value" @change="change">
    <option v-for="l in LOCALES" :key="l" :value="l" :lang="l">{{ t(`languages.${l}`) }}</option>
  </select>
</template>
