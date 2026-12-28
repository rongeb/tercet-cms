<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api.ts'
import DataTable from '../components/DataTable.vue'
import LoadState from '../components/LoadState.vue'
import PageHeader from '../components/PageHeader.vue'
import { useFormat } from '../composables/useFormat.ts'
import { useLoad } from '../composables/useLoad.ts'
import type { Row } from '../types.ts'

const { t, te } = useI18n()
const { date } = useFormat()
const { data, error, reload } = useLoad(() => api.get<{ rows: Row[] }>('/audit'))
const COLUMNS = { at: 'date', username: 'user', action: 'action', target: 'target', ip: 'ip' }
const columns = computed(() => Object.entries(COLUMNS).map(([key, name]) => ({ key, label: t(`audit.${name}`) })))
// "pages 12": the name of the list is translated.
const target = (value: string) => value.replace(/^([\w-]+) (\d+)$/, (all, resource, id) => (te(`resources.${resource}.one`, 'en') ? `${t(`resources.${resource}.one`)} ${id}` : all))
const text = (row: Row, key: string) => (key === 'at' ? date(row.at)
  : key === 'action' ? (te(`audit.actions.${row.action}`, 'en') ? t(`audit.actions.${row.action}`) : row.action)
    : key === 'target' ? target(row.target ?? '') : String(row[key] ?? ''))
</script>

<template>
  <PageHeader :title="t('audit.title')" :intro="t('audit.help')" />
  <LoadState :ready="!!data" :error="error" @retry="reload"><DataTable :columns="columns" :rows="data!.rows" :text="text" /></LoadState>
</template>
