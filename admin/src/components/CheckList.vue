<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Check } from '../types.ts'

const { checks } = defineProps<{ checks: Check[] }>()
const { t } = useI18n()
const ORDER = { fail: 0, warn: 1, ok: 2 }
const sorted = computed(() => [...checks].sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.weight - a.weight))
const label = (c: Check) => t(`seo.checks.${c.code}.label`, c.params ?? {}, Number(c.params?.n ?? 1))
</script>

<template>
  <ul class="list-unstyled">
    <li v-for="c in sorted" :key="c.code" class="check">
      <span class="state" :class="c.status">{{ t(`seo.status.${c.status}`) }}</span>
      <div class="admin-min0"><strong>{{ label(c) }}</strong><div v-if="c.status !== 'ok'" class="admin-cell">{{ t(`seo.checks.${c.code}.advice`, c.params ?? {}) }}</div></div>
    </li>
  </ul>
</template>

<style scoped>
.check { display: flex; gap: .75rem; padding: .5rem 0; border-bottom: 1px solid var(--bs-border-color); }
.state { flex: none; width: 6rem; font-size: .8rem; font-weight: 600; padding-top: .15rem; }
.ok { color: #146c43; }
.warn { color: #7a5b00; }
.fail { color: #b02a37; }
</style>
