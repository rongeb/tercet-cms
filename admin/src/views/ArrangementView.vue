<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api.ts'
import { inOrder, type Placed } from '../arrangement.ts'
import LoadState from '../components/LoadState.vue'
import PageHeader from '../components/PageHeader.vue'
import SortableList from '../components/SortableList.vue'
import { useLoad } from '../composables/useLoad.ts'
import { useNotify } from '../composables/useNotify.ts'
import { useSubmit } from '../composables/useSubmit.ts'
import { useUnsaved } from '../composables/useUnsaved.ts'
import type { PageRow } from '../types.ts'

interface Content extends Placed { title: string; type: string }
interface Section extends Placed { title: string; contents: Content[] }

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const notify = useNotify()
const { busy, submit } = useSubmit()

const sections = shallowRef<Section[]>([])
const { markSaved } = useUnsaved(() => sections.value)
const { data, error, loading, reload } = useLoad(
  () => api.get<{ pages: PageRow[]; page: PageRow | null; sections: Section[] }>(`/arrangement?page=${encodeURIComponent(String(route.query.page ?? ''))}`),
  (loaded) => { sections.value = inOrder(loaded.sections).map((s) => ({ ...s, contents: inOrder(s.contents) })); markSaved() },
)
watch(() => route.query.page, () => { if (route.name === 'arrangement') void reload() })
const page = computed(() => data.value?.page)

async function choose(event: Event) {
  const select = event.target as HTMLSelectElement
  // The person stays: the list shows the displayed page again.
  if (await router.push({ name: 'arrangement', query: { page: select.value } })) select.value = String(page.value?.id)
}
const setContents = (index: number, contents: Content[]) => { sections.value = sections.value.map((s, i) => (i === index ? { ...s, contents } : s)) }

async function save() {
  const only = ({ id, position }: Placed) => ({ id, position })
  if (!(await submit(() => api.put(`/arrangement/${page.value!.id}`, { sections: sections.value.map(only), contents: sections.value.flatMap((s) => s.contents).map(only) })))) return
  markSaved()
  notify.success(t('arrangement.saved'))
}
</script>

<template>
  <PageHeader :title="t('arrangement.title')" :intro="t('arrangement.help')" />
  <LoadState :ready="!!data" :error="error" @retry="reload">
    <p v-if="!page">{{ t('arrangement.none') }} <RouterLink to="/pages/new">{{ t('dashboard.newPage') }}</RouterLink></p>
    <template v-else>
      <div class="d-flex flex-wrap align-items-end gap-2 mb-4">
        <div class="flex-grow-1 admin-narrow"><label class="form-label" for="page">{{ t('arrangement.choose') }}</label>
          <select id="page" class="form-select" :value="page.id" @change="choose"><option v-for="p in data!.pages" :key="p.id" :value="p.id">{{ p.title }}{{ p.area ? ` (${p.area})` : '' }}</option></select></div>
        <RouterLink class="btn btn-outline-secondary" :to="{ path: '/sections/new', query: { page_id: page.id } }">{{ t('arrangement.newSection') }}</RouterLink>
        <RouterLink class="btn btn-outline-secondary" :to="`/pages/${page.id}/history`">{{ t('history.title') }}</RouterLink>
        <a class="btn btn-outline-secondary" :href="`/admin/seo/preview/${page.id}`" target="_blank" rel="noopener">{{ t('common.preview') }}</a>
      </div>
      <!-- A move made while another page is loading would be erased when that page arrives. -->
      <div :inert="loading" :aria-busy="loading">
      <SortableList v-model="sections">
        <template #title="{ item, label }"><RouterLink class="fw-semibold" :to="`/sections/${item.id}`">{{ label }}</RouterLink></template>
        <template #children="{ item, index }">
          <div class="ps-4 pe-2 pb-2">
            <SortableList :model-value="item.contents" @update:model-value="setContents(index, $event)">
              <template #title="{ item: content, label }"><RouterLink :to="`/contents/${content.id}`">{{ label }}</RouterLink> <span class="small text-secondary">{{ t(`options.type.${content.type}`) }}</span></template>
            </SortableList>
            <RouterLink class="small" :to="{ path: '/contents/new', query: { section_id: item.id } }">{{ t('arrangement.newContent') }}</RouterLink>
          </div>
        </template>
      </SortableList>
      <button v-if="sections.length" type="button" class="btn btn-primary mt-2" :disabled="busy" @click="save">{{ t('arrangement.save') }}</button>
      <p v-else>{{ t('common.empty') }}</p>
      </div>
    </template>
  </LoadState>
</template>
