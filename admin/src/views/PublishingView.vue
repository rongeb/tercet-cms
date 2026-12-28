<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api.ts'
import DataTable from '../components/DataTable.vue'
import LoadState from '../components/LoadState.vue'
import PageHeader from '../components/PageHeader.vue'
import PageState from '../components/PageState.vue'
import { useLoad } from '../composables/useLoad.ts'
import { useNotify } from '../composables/useNotify.ts'
import { usePublish } from '../composables/usePublish.ts'
import { useSubmit } from '../composables/useSubmit.ts'
import type { PageRow, Row } from '../types.ts'

const { t } = useI18n()
const notify = useNotify()
const { busy: clearing, submit } = useSubmit()
const { busy, publish, unpublish } = usePublish()
const { data, error, reload } = useLoad(() => api.get<{ pages: PageRow[] }>('/publishing'))
const { data: cache, error: cacheError, reload: reloadCache } = useLoad(() => api.get<{ enabled: boolean; connected: boolean; pages: number }>('/cache'))

const columns = computed(() => [{ key: 'title', label: t('common.page') }, { key: 'area', label: t('common.area') }, { key: 'state', label: t('common.status') }])
const text = (row: Row, key: string) => (key === 'area' ? row.area ?? t('common.publicSite')
  : key === 'state' ? t(`options.state.${row.state}`) : String(row[key] ?? ''))

const run = async (action: typeof publish, row: Row) => { if (await action(row as PageRow)) await reload() }
async function clear() {
  if (!(await submit(() => api.remove('/cache')))) return
  notify.success(t('publishing.cacheCleared'))
  await reloadCache()
}
</script>

<template>
  <PageHeader :title="t('publishing.title')" :intro="t('publishing.help')" />
  <LoadState :ready="!!data" :error="error" @retry="reload">
    <DataTable :columns="columns" :rows="data!.pages" :text="text">
      <template #state="{ row }"><PageState :page="row as PageRow" /></template>
      <template #actions="{ row }">
        <a class="me-3" :href="`/admin/seo/preview/${row.id}`" target="_blank" rel="noopener">{{ t('common.preview') }}</a>
        <RouterLink class="me-3" :to="`/pages/${row.id}/history`" :aria-label="`${t('history.title')} ${row.title}`">{{ t('history.title') }}</RouterLink>
        <button v-if="row.state !== 'draft'" type="button" class="btn btn-sm btn-outline-secondary" :disabled="busy" :aria-label="`${t('publishing.unpublish')} ${row.title}`" @click="run(unpublish, row)">{{ t('publishing.unpublish') }}</button>
        <button v-if="row.state !== 'live'" type="button" class="btn btn-sm btn-primary ms-1" :disabled="busy" :aria-label="`${t('publishing.publish')} ${row.title}`" @click="run(publish, row)">{{ t('publishing.publish') }}</button>
      </template>
    </DataTable>
  </LoadState>
  <h2 class="h5 mt-4">{{ t('publishing.cacheTitle') }}</h2>
  <LoadState :ready="!!cache" :error="cacheError" @retry="reloadCache">
    <p class="admin-text">{{ !cache!.enabled ? t('publishing.cacheOff') : cache!.connected ? t('publishing.cacheOn', { n: cache!.pages }, cache!.pages) : t('publishing.cachePaused') }}</p>
    <button v-if="cache!.enabled" type="button" class="btn btn-outline-secondary" :disabled="clearing" @click="clear">{{ t('publishing.clearCache') }}</button>
  </LoadState>
</template>
