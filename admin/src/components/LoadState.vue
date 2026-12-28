<script setup lang="ts">
import { useI18n } from 'vue-i18n'

const { ready, error } = defineProps<{ ready: boolean; error: string }>()
const emit = defineEmits<{ retry: [] }>()
const { t } = useI18n()
</script>

<template>
  <div v-if="error" class="alert alert-danger d-flex align-items-center gap-3" role="alert">
    <span class="flex-grow-1">{{ error }}</span>
    <button type="button" class="btn btn-sm btn-outline-danger" @click="emit('retry')">{{ t('common.retry') }}</button>
  </div>
  <p v-if="!ready && !error" class="text-secondary">{{ t('app.loading') }}</p>
  <slot v-if="ready" />
</template>
