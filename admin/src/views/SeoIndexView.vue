<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api.ts'
import DataTable from '../components/DataTable.vue'
import LoadState from '../components/LoadState.vue'
import PageHeader from '../components/PageHeader.vue'
import ScoreBadge from '../components/ScoreBadge.vue'
import { useLoad } from '../composables/useLoad.ts'
import type { Row } from '../types.ts'

const { t } = useI18n()
const { data, error, reload } = useLoad(() => api.get<{ rows: Row[]; indexable: boolean; llms: boolean }>('/seo'))
const columns = computed(() => [{ key: 'title', label: t('common.page') }, { key: 'published', label: t('common.status') }, { key: 'seo', label: 'SEO' }, { key: 'geo', label: 'GEO' }, { key: 'todo', label: t('seo.toFix') }])
const text = (row: Row, key: string) => (key === 'published' ? t(row.published ? 'common.published' : 'common.draft') : String(row[key] ?? ''))
</script>

<template>
  <PageHeader :title="t('seo.title')" :intro="t('seo.intro')"><RouterLink class="btn btn-outline-secondary" to="/seo/settings">{{ t('seo.settings.title') }}</RouterLink></PageHeader>
  <LoadState :ready="!!data" :error="error" @retry="reload">
    <p v-if="!data!.indexable" class="alert alert-warning">{{ t('seo.excluded') }} <RouterLink to="/seo/settings">{{ t('seo.changeSettings') }}</RouterLink></p>
    <p v-if="!data!.rows.length">{{ t('seo.none') }}</p>
    <DataTable v-else :columns="columns" :rows="data!.rows" :text="text">
      <template #seo="{ row }"><ScoreBadge area="SEO" :value="row.seo" /></template>
      <template #geo="{ row }"><ScoreBadge area="GEO" :value="row.geo" /></template>
      <template #actions="{ row }"><RouterLink class="btn btn-sm btn-primary" :to="`/seo/pages/${row.id}`" :aria-label="`${t('seo.optimise')} ${row.title}`">{{ t('seo.optimise') }}</RouterLink></template>
    </DataTable>
    <p class="small">{{ t('seo.generated') }} <a href="/robots.txt" target="_blank" rel="noopener">robots.txt</a>, <a href="/sitemap.xml" target="_blank" rel="noopener">sitemap.xml</a><template v-if="data!.llms">, <a href="/llms.txt" target="_blank" rel="noopener">llms.txt</a></template></p>
  </LoadState>
</template>
