<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { PageRow } from '../types.ts'

const { page } = defineProps<{ page: Pick<PageRow, 'state' | 'position'> }>()
const { t } = useI18n()
const COLORS = { draft: 'text-bg-secondary', live: 'text-bg-success', changed: 'text-bg-warning' }
</script>

<template>
  <span class="badge" :class="COLORS[page.state]">{{ t(`options.state.${page.state}`) }}</span>
  <span v-if="page.position < 0" class="small text-secondary ms-1">{{ t('publishing.hiddenPosition') }}</span>
</template>
