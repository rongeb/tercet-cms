<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api.ts'
import LoadState from '../components/LoadState.vue'
import PageHeader from '../components/PageHeader.vue'
import PageState from '../components/PageState.vue'
import { useConfirm } from '../composables/useConfirm.ts'
import { useFormat } from '../composables/useFormat.ts'
import { useLoad } from '../composables/useLoad.ts'
import { useNotify } from '../composables/useNotify.ts'
import { usePublish } from '../composables/usePublish.ts'
import { useSubmit } from '../composables/useSubmit.ts'
import { session } from '../session.ts'
import type { PageRow } from '../types.ts'

interface Version { id: number; author: string; created_at: string; current: boolean }

const { id } = defineProps<{ id: string }>()
const { t } = useI18n()
const { date } = useFormat()
const { confirm } = useConfirm()
const notify = useNotify()
const { busy: restoring, submit } = useSubmit()
const { busy: publishing, publish, unpublish } = usePublish()
const { data, error, reload } = useLoad(() => api.get<{ page: PageRow; versions: Version[] }>(`/pages/${id}/versions`))
const busy = computed(() => restoring.value || publishing.value)
const online = computed(() => data.value?.versions.find((v) => v.current))

async function restore(version: Version) {
  const key = version.current ? 'discard' : 'restore'
  if (!(await confirm({ title: t(`history.${key}Title`), text: t(`history.${key}Text`), accept: t(`history.${key}`), refuse: t('common.cancel'), danger: true }))) return
  if (!(await submit(() => api.post(`/pages/${id}/restore`, { version: version.id })))) return
  notify.success(t(`history.${key}Done`))
  await reload()
}
const run = async (action: typeof publish) => { if (await action(data.value!.page)) await reload() }
</script>

<template>
  <PageHeader :title="`${t('history.title')}${data ? ` – ${data.page.title}` : ''}`">
    <a class="btn btn-outline-secondary" :href="`/admin/seo/preview/${id}`" target="_blank" rel="noopener">{{ t('history.preview') }}</a>
    <RouterLink class="btn btn-outline-secondary" :to="`/pages/${id}`">{{ t('common.edit') }}</RouterLink>
  </PageHeader>
  <LoadState :ready="!!data" :error="error" @retry="reload">
    <p class="mb-2"><PageState :page="data!.page" /></p>
    <p class="admin-text">{{ t(`history.state.${data!.page.state}`) }} <template v-if="!session.isAdmin.value && data!.page.state !== 'live'">{{ t('history.askAdmin') }}</template></p>
    <div class="d-flex flex-wrap gap-2 mb-4">
      <button v-if="session.isAdmin.value && data!.page.state !== 'live'" type="button" class="btn btn-primary" :disabled="busy" @click="run(publish)">{{ t('publishing.publish') }}</button>
      <button v-if="online && data!.page.state === 'changed'" type="button" class="btn btn-outline-danger" :disabled="busy" @click="restore(online)">{{ t('history.discard') }}</button>
      <button v-if="session.isAdmin.value && data!.page.state !== 'draft'" type="button" class="btn btn-outline-secondary" :disabled="busy" @click="run(unpublish)">{{ t('publishing.unpublish') }}</button>
    </div>
    <h2 class="h5">{{ t('history.versions') }}</h2>
    <p v-if="!data!.versions.length">{{ t('history.none') }}</p>
    <template v-else>
      <p class="admin-text text-secondary">{{ t('history.help') }}</p>
      <ul class="list-group admin-narrow">
        <li v-for="v in data!.versions" :key="v.id" class="list-group-item d-flex flex-wrap justify-content-between align-items-center gap-2">
          <span>{{ date(v.created_at) }}<span v-if="v.author" class="text-secondary"> – {{ v.author }}</span></span>
          <span v-if="v.current" class="badge text-bg-success">{{ t('history.online') }}</span>
          <button v-else type="button" class="btn btn-sm btn-outline-secondary" :disabled="busy" :aria-label="`${t('history.restore')} ${date(v.created_at)}`" @click="restore(v)">{{ t('history.restore') }}</button>
        </li>
      </ul>
    </template>
  </LoadState>
</template>
