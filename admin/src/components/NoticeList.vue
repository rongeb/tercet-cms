<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useNotify } from '../composables/useNotify.ts'

const { t } = useI18n()
const { notices, dismiss } = useNotify()
</script>

<template>
  <div class="notices">
    <div v-for="n in notices" :key="n.id" class="alert shadow-sm d-flex align-items-start gap-3 mb-2" :class="`alert-${n.kind}`" :role="n.kind === 'danger' ? 'alert' : 'status'">
      <span class="flex-grow-1 admin-min0 admin-cell">{{ n.text }}</span>
      <button type="button" class="btn-close" :aria-label="t('app.close')" @click="dismiss(n.id)" />
    </div>
  </div>
</template>

<style scoped>
.notices { position: fixed; z-index: 1100; right: 1rem; bottom: 1rem; width: min(26rem, calc(100% - 2rem)); }
</style>
