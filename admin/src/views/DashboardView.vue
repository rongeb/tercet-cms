<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api.ts'
import DataTable from '../components/DataTable.vue'
import LoadState from '../components/LoadState.vue'
import PageHeader from '../components/PageHeader.vue'
import PageState from '../components/PageState.vue'
import { useLoad } from '../composables/useLoad.ts'
import type { PageRow, Row } from '../types.ts'

const { t } = useI18n()
const { data, error, reload } = useLoad(() => api.get<{ counts: Record<'comments' | 'uploads' | 'members', number>; pages: PageRow[] }>('/dashboard'))
const todo = computed(() => (['comments', 'uploads', 'members'] as const).map((key) => ({ key, n: data.value?.counts[key] ?? 0 })).filter(({ n }) => n > 0))
const columns = computed(() => [{ key: 'title', label: t('common.page') }, { key: 'area', label: t('common.area') }, { key: 'state', label: t('common.status') }])
const text = (row: Row, key: string) => (key === 'area' ? row.area ?? t('common.publicSite') : key === 'state' ? t(`options.state.${row.state}`) : String(row[key] ?? ''))
</script>

<template>
  <PageHeader :title="t('dashboard.title')" />
  <LoadState :ready="!!data" :error="error" @retry="reload">
    <template v-if="todo.length">
      <h2 class="h5">{{ t('dashboard.todo') }}</h2>
      <ul class="list-group admin-narrow mb-4">
        <li v-for="i in todo" :key="i.key" class="list-group-item"><RouterLink :to="`/${i.key}`">{{ t(`dashboard.${i.key}`, { n: i.n }) }}</RouterLink></li>
      </ul>
    </template>
    <div class="d-flex justify-content-between align-items-center mb-2">
      <h2 class="h5 mb-0">{{ t('dashboard.pages') }}</h2>
      <RouterLink class="btn btn-sm btn-primary" to="/pages/new">{{ t('dashboard.newPage') }}</RouterLink>
    </div>
    <p v-if="!data!.pages.length">{{ t('dashboard.none') }}</p>
    <DataTable v-else :columns="columns" :rows="data!.pages" :text="text">
      <template #title="{ row }"><RouterLink :to="`/pages/${row.id}`">{{ row.title }}</RouterLink></template>
      <template #state="{ row }"><PageState :page="row as PageRow" /></template>
      <template #actions="{ row }">
        <RouterLink :to="`/pages/${row.id}/history`">{{ t('history.title') }}</RouterLink> ·
        <RouterLink :to="{ name: 'arrangement', query: { page: row.id } }">{{ t('nav.arrangement') }}</RouterLink> ·
        <a :href="`/admin/seo/preview/${row.id}`" target="_blank" rel="noopener">{{ t('common.preview') }}</a>
        <template v-if="row.scope === 'public'"> · <RouterLink :to="`/seo/pages/${row.id}`">SEO</RouterLink></template>
      </template>
    </DataTable>
  </LoadState>
</template>
