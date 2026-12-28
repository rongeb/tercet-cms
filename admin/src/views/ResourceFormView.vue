<script setup lang="ts">
import { computed, reactive, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { api, openPage } from '../api.ts'
import FieldInput from '../components/FieldInput.vue'
import LoadState from '../components/LoadState.vue'
import UserSignIn from '../components/UserSignIn.vue'
import PageHeader from '../components/PageHeader.vue'
import { useLoad } from '../composables/useLoad.ts'
import { useMessage } from '../composables/useMessage.ts'
import { useNotify } from '../composables/useNotify.ts'
import { useSourceCopy } from '../composables/useSourceCopy.ts'
import { useSubmit } from '../composables/useSubmit.ts'
import { session } from '../session.ts'
import { useUnsaved } from '../composables/useUnsaved.ts'
import type { FieldDef, ResourceData, Row } from '../types.ts'

const { resource, id = '' } = defineProps<{ resource: string; id?: string }>()
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const notify = useNotify()
const { report } = useMessage()
const { busy, submit, errorOf } = useSubmit()

const fields = shallowRef<FieldDef[]>([])
const values = reactive<Row>({})
const { markSaved } = useUnsaved(() => values)
const { sourceUrl, loaded: sourceLoaded, choose: chooseSource } = useSourceCopy(values)

/** A value coming from the address ("?section_id=5") is text: it is converted to the type used by the list. */
const typedValue = (field: FieldDef, value: unknown) => field.options?.find((o) => String(o.value) === String(value))?.value ?? value
function fill(data: ResourceData, kept: Row = {}) {
  fields.value = data.fields
  const next = Object.fromEntries(data.fields.map((f) => [f.name, typedValue(f, kept[f.name] ?? data.values[f.name])]))
  for (const name of Object.keys(values)) delete values[name]
  Object.assign(values, next)
}

const query = (extra: Record<string, unknown> = {}) => new URLSearchParams(Object.entries({ ...route.query, ...extra }).map(([k, v]) => [k, String(v)])).toString()
const { data, error, reload } = useLoad(() => api.get<ResourceData>(id ? `/${resource}/${id}` : `/${resource}/new?${query()}`), (loaded) => { fill(loaded); sourceLoaded(loaded, !id); markSaved() })

// The type of a content determines its fields; it can no longer be changed afterwards.
const typeLocked = computed(() => !!id && resource === 'contents')
const shareable = computed(() => typeLocked.value && !!data.value && data.value.type !== 'link')
async function setValue(field: FieldDef, value: unknown) {
  if (resource === 'contents' && field.name === 'source_id') return chooseSource(value)
  if (resource !== 'contents' || field.name !== 'type' || value === values.type) { values[field.name] = value; return }
  try { fill(await api.get<ResourceData>(`/contents/new?${query({ type: value })}`), { ...values, type: value }) } catch (problem) { report(problem) }
}

const title = computed(() => (id ? `${t(`resources.${resource}.one`)}${name.value ? ` – ${name.value}` : ''}` : t(`resources.${resource}.new`)))
const name = computed(() => data.value?.values.title || data.value?.values.label || data.value?.values.name || data.value?.values.username || data.value?.values.email || '')

const external = computed(() => resource === 'users' && session.providers.value.length > 0)

const PREVIEW_TAB = 'tercet-preview'
/** Shows the page with the current input, without saving anything. */
async function preview() {
  // Opened during the click: after waiting for the server, the browser would block this new tab.
  const tab = window.open('', PREVIEW_TAB)
  if (!tab) { notify.failure(t('common.previewBlocked')); return }
  const path = id ? `/${resource}/${id}` : `/${resource}`
  if (!(await submit(() => api.post(`${path}/preview`, values)))) { tab.close(); return }
  openPage(`/preview${path}`, values, PREVIEW_TAB)
  tab.focus()
}

async function save() {
  let saved: { id: number } | undefined
  if (!(await submit(async () => { saved = id ? await api.put(`/${resource}/${id}`, values) : await api.post(`/${resource}`, values) }))) return
  markSaved()
  // Read again from the server: the created address or the cleaned HTML must be the ones displayed.
  if (id) await reload()
  else await router.replace(`/${resource}/${saved!.id}`)
  notify.success(t(data.value?.draft ? 'common.savedDraft' : 'common.saved'))
}
</script>

<template>
  <PageHeader :title="title">
    <RouterLink v-if="id && resource === 'pages'" class="btn btn-outline-secondary" :to="`/pages/${id}/history`">{{ t('history.title') }}</RouterLink>
    <RouterLink v-if="shareable" class="btn btn-outline-secondary" :to="{ path: '/contents/new', query: { type: 'link', source_id: id } }">{{ t('contents.share') }}</RouterLink>
    <RouterLink class="btn btn-outline-secondary" :to="`/${resource}`">{{ t(`resources.${resource}.title`) }}</RouterLink>
  </PageHeader>
  <LoadState :ready="!!data" :error="error" @retry="reload">
    <form novalidate @submit.prevent="save">
      <template v-for="f in fields" :key="f.name">
        <FieldInput :field="f" :resource="resource" :readonly="data!.readonly || (typeLocked && f.name === 'type')" :error="errorOf(f.name)"
          :model-value="values[f.name]" @update:model-value="setValue(f, $event)" />
        <p v-if="f.name === 'source_id' && sourceUrl" class="form-text mt-n2 mb-3">{{ t('contents.sourceUrl') }} <code>{{ sourceUrl }}</code></p>
        <p v-if="external && !id && f.name === 'password'" class="form-text mt-n2 mb-3">{{ t('identity.optionalPassword') }}</p>
      </template>
      <div v-if="!data!.readonly" class="d-flex flex-wrap align-items-center gap-2">
        <button class="btn btn-primary" :disabled="busy">{{ t('common.save') }}</button>
        <template v-if="data!.preview">
          <button type="button" class="btn btn-outline-secondary" :disabled="busy" aria-describedby="preview-help" @click="preview">{{ t('common.preview') }}</button>
          <span id="preview-help" class="form-text mt-0">{{ t('common.previewHelp') }}</span>
        </template>
      </div>
    </form>
    <UserSignIn v-if="external && id" :id="id" :key="id" />
  </LoadState>
</template>
