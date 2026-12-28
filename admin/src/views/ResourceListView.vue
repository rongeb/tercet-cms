<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api.ts'
import DataTable from '../components/DataTable.vue'
import LoadState from '../components/LoadState.vue'
import PageHeader from '../components/PageHeader.vue'
import { useDelete } from '../composables/useDelete.ts'
import { useFormat } from '../composables/useFormat.ts'
import { useLoad } from '../composables/useLoad.ts'
import { useNotify } from '../composables/useNotify.ts'
import type { ListData, Row } from '../types.ts'

const { resource } = defineProps<{ resource: string }>()
const { t } = useI18n()
const { date } = useFormat()
const remove = useDelete()
const notify = useNotify()
const { data, error, reload } = useLoad(() => api.get<ListData>(`/${resource}`))

const formats = computed(() => new Map(data.value?.columns.map((c) => [c.key, c.format])))
const columns = computed(() => (data.value?.columns ?? []).map((c) => ({ key: c.key, label: t(`resources.${resource}.columns.${c.key}`) })))
const origin = location.origin

function text(row: Row, key: string): string {
  const value = row[key]
  switch (formats.value.get(key)) {
    case 'date': return date(value)
    case 'bool': return t(value ? 'common.yes' : 'common.no')
    case 'visible': return value < 0 ? `${value} (${t('common.hidden')})` : String(value)
    case 'status': return t(`options.${key}.${value}`)
    default: return key === 'link' ? origin + value : key === 'area' ? value ?? t('common.publicSite') : String(value ?? '')
  }
}
const nameOf = (row: Row) => String(row.title || row.label || row.name || row.username || row.email || t('common.untitled'))
async function copyLink(row: Row) {
  const link = text(row, 'link')
  // Without access to the clipboard, the link is displayed so that it can be copied by hand.
  try { await navigator.clipboard.writeText(link); notify.success(t('common.linkCopied')) } catch { notify.failure(link) }
}
async function removeRow(row: Row) {
  if (await remove(`/${resource}/${row.id}`, nameOf(row), data.value?.deleteWarning ? t(`resources.${resource}.deleteWarning`) : '',
    data.value?.draft && resource !== 'pages' ? t('deletion.draft') : undefined)) await reload()
}
</script>

<template>
  <PageHeader :title="t(`resources.${resource}.title`)" :intro="data?.intro ? t(`resources.${resource}.intro`) : ''">
    <RouterLink v-if="data?.creatable" class="btn btn-primary" :to="`/${resource}/new`">{{ t(`resources.${resource}.new`) }}</RouterLink>
  </PageHeader>
  <LoadState :ready="!!data" :error="error" @retry="reload">
    <DataTable :columns="columns" :rows="data!.rows" :text="text">
      <template #cell="{ row, column }">
        <RouterLink v-if="column === columns[0]?.key && formats.get(column) !== 'date'" class="admin-cell" :to="`/${resource}/${row.id}`">{{ text(row, column) || t('common.untitled') }}</RouterLink>
        <span v-else class="admin-cell">{{ text(row, column) }}</span>
      </template>
      <template #actions="{ row }">
        <button v-if="row.link" type="button" class="btn btn-sm btn-outline-primary me-1" :aria-label="`${t('common.copyLink')} ${nameOf(row)}`" @click="copyLink(row)">{{ t('common.copyLink') }}</button>
        <RouterLink class="btn btn-sm btn-outline-secondary me-1" :to="`/${resource}/${row.id}`" :aria-label="`${t(data!.readonly ? 'common.read' : 'common.edit')} ${nameOf(row)}`">{{ t(data!.readonly ? 'common.read' : 'common.edit') }}</RouterLink>
        <button type="button" class="btn btn-sm btn-outline-danger" :aria-label="`${t('common.delete')} ${nameOf(row)}`" @click="removeRow(row)">{{ t('common.delete') }}</button>
      </template>
    </DataTable>
  </LoadState>
</template>
