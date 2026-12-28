<script setup lang="ts">
import { shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api.ts'
import { session } from '../session.ts'

/** With an invitation token, the chosen account will be linked; without a token, it must already be. */
const { token = '' } = defineProps<{ token?: string }>()
const emit = defineEmits<{ failed: [error: unknown] }>()
const { t } = useI18n()
const busy = shallowRef(false)

async function leave(provider: string) {
  busy.value = true
  try {
    const { url } = await api.post<{ url: string }>(`/auth/${provider}`, token ? { token } : {})
    window.location.assign(url)
  } catch (error) {
    busy.value = false
    emit('failed', error)
  }
}
</script>

<template>
  <div class="d-grid gap-2">
    <button v-for="provider in session.providers.value" :key="provider" type="button" class="btn btn-outline-secondary" :disabled="busy" @click="leave(provider)">
      {{ t('identity.continue', { provider: t(`identity.providers.${provider}`) }) }}
    </button>
  </div>
</template>
