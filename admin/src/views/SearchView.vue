<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api.ts'
import LoadState from '../components/LoadState.vue'
import PageHeader from '../components/PageHeader.vue'
import { useLoad } from '../composables/useLoad.ts'

interface Result { id: number; title: string; visible: boolean; page: string; section: string; extract: string }
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const asked = computed(() => String(route.query.q ?? ''))
const query = shallowRef(asked.value)
const { data, error, reload } = useLoad(async () => (asked.value ? api.get<{ results: Result[] }>(`/search?q=${encodeURIComponent(asked.value)}`) : { results: [] }))
watch(asked, (q) => { if (route.name === 'search') { query.value = q; void reload() } })
</script>

<template>
  <PageHeader :title="t('search.title')" />
  <form class="d-flex gap-2 admin-narrow mb-4" role="search" @submit.prevent="router.push({ query: { q: query.trim() } })">
    <input v-model="query" class="form-control" type="search" :placeholder="t('search.placeholder')" :aria-label="t('search.placeholder')">
    <button class="btn btn-primary">{{ t('search.submit') }}</button>
  </form>
  <LoadState :ready="!!data" :error="error" @retry="reload">
    <template v-if="asked">
      <p role="status">{{ t('search.count', { n: data!.results.length }, data!.results.length) }}</p>
      <div v-for="r in data!.results" :key="r.id" class="mb-3">
        <RouterLink :to="`/contents/${r.id}`">{{ r.title || t('common.untitled') }}</RouterLink> <span v-if="!r.visible" class="badge text-bg-secondary">{{ t('search.notVisible') }}</span>
        <div class="small text-secondary">{{ r.page }} › {{ r.section }}</div><div class="admin-cell">{{ r.extract }}</div>
      </div>
    </template>
  </LoadState>
</template>
