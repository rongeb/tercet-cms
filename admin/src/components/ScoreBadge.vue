<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const { area, value } = defineProps<{ area: 'SEO' | 'GEO'; value: number }>()
const { t } = useI18n()
const level = computed(() => (value >= 80 ? 'ok' : value >= 50 ? 'warn' : 'fail'))
</script>

<template>
  <span class="score" :class="level" :aria-label="t('seo.score', { area, n: value })" role="img">{{ value }}<small>/100</small></span>
</template>

<style scoped>
.score { font-weight: 700; padding: .15rem .5rem; border-radius: .25rem; }
.score small { font-weight: 400; }
.ok { background: #d1e7dd; color: #0a3622; }
.warn { background: #fff3cd; color: #664d03; }
.fail { background: #f8d7da; color: #58151c; }
</style>
