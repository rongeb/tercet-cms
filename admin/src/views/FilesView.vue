<script setup lang="ts">
import { shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api.ts'
import LoadState from '../components/LoadState.vue'
import PageHeader from '../components/PageHeader.vue'
import { useDelete } from '../composables/useDelete.ts'
import { useFormat } from '../composables/useFormat.ts'
import { useLoad } from '../composables/useLoad.ts'
import { useMessage } from '../composables/useMessage.ts'
import { useNotify } from '../composables/useNotify.ts'
import { useSubmit } from '../composables/useSubmit.ts'
import type { LibraryFile } from '../types.ts'

const { t } = useI18n()
const { size } = useFormat()
const notify = useNotify()
const { report } = useMessage()
const remove = useDelete()
const { busy, submit, errorOf } = useSubmit()
const { data, error, reload } = useLoad(() => api.get<{ accept: string; files: LibraryFile[] }>('/files'))

const form = useTemplateRef<HTMLFormElement>('form')
const label = shallowRef('')
const meta = shallowRef('')

async function upload() {
  // The file goes last: the server reads the texts before saving it.
  const body = new FormData()
  body.append('label', label.value)
  body.append('meta', meta.value)
  const file = form.value!.querySelector<HTMLInputElement>('#file')!.files?.[0]
  if (file) body.append('file', file)
  if (!(await submit(() => api.post('/files', body)))) return
  form.value!.reset()
  label.value = meta.value = ''
  notify.success(t('files.added'))
  await reload()
}
async function update(file: LibraryFile, event: Event) {
  const fields = new FormData(event.target as HTMLFormElement)
  if (await submit(() => api.put(`/files/${file.id}`, Object.fromEntries(fields)))) notify.success(t('common.saved'))
}
async function removeFile(file: LibraryFile) {
  try {
    const { live, contents } = await api.get<{ live: boolean; contents: { id: number; title: string }[] }>(`/files/${file.id}/usage`)
    const warning = contents.length ? t('files.usedIn', { list: contents.map((c) => c.title || t('common.untitled')).join(', ') }) + (live ? ` ${t('files.usedLive')}` : '') : ''
    if (await remove(`/files/${file.id}`, file.name, warning)) await reload()
  } catch (problem) { report(problem) }
}
async function copy(file: LibraryFile) {
  try { await navigator.clipboard.writeText(file.url); notify.success(t('files.copied')) } catch { notify.failure(file.url) }
}
</script>

<template>
  <PageHeader :title="t('files.title')" />
  <LoadState :ready="!!data" :error="error" @retry="reload">
    <form ref="form" class="border rounded p-3 mb-4 admin-text" @submit.prevent="upload">
      <h2 class="h5">{{ t('files.add') }}</h2>
      <div class="mb-3"><label class="form-label" for="file">{{ t('files.choose') }}</label>
        <input id="file" class="form-control" :class="{ 'is-invalid': errorOf('file') }" type="file" name="file" :accept="data!.accept" aria-describedby="file-help">
        <div id="file-help"><div v-if="errorOf('file')" class="invalid-feedback d-block">{{ errorOf('file') }}</div><div class="form-text">{{ t('files.convert') }}</div></div></div>
      <div class="mb-3"><label class="form-label" for="label">{{ t('files.label') }}</label><input id="label" v-model="label" class="form-control" maxlength="128"></div>
      <div class="mb-3"><label class="form-label" for="meta">{{ t('files.meta') }}</label><input id="meta" v-model="meta" class="form-control" maxlength="2000"></div>
      <button class="btn btn-primary" :disabled="busy">{{ t('files.submit') }}</button>
    </form>
    <p v-if="!data!.files.length">{{ t('files.none') }}</p>
    <div class="grid">
      <div v-for="f in data!.files" :key="f.id" class="card">
        <div class="card-body d-flex gap-3">
          <img class="admin-thumb" :src="f.preview" alt="" loading="lazy">
          <div class="flex-grow-1 admin-min0">
            <a class="admin-cell" :href="f.url" target="_blank" rel="noopener">{{ f.name }}</a> <span class="small text-secondary">{{ size(Number(f.size)) }}</span>
            <form class="my-2" @submit.prevent="update(f, $event)">
              <input class="form-control form-control-sm mb-1" name="label" :value="f.label" maxlength="128" :placeholder="t('files.label')" :aria-label="t('files.labelOf', { name: f.name })">
              <input class="form-control form-control-sm mb-1" name="meta" :value="f.meta" maxlength="2000" :placeholder="t('files.meta')" :aria-label="t('files.metaOf', { name: f.name })">
              <button class="btn btn-sm btn-outline-secondary" :aria-label="`${t('common.save')} ${f.name}`">{{ t('common.save') }}</button>
            </form>
            <button type="button" class="btn btn-sm btn-link p-0 me-3" :aria-label="`${t('files.copy')} ${f.name}`" @click="copy(f)">{{ t('files.copy') }}</button>
            <button type="button" class="btn btn-sm btn-link link-danger p-0" :aria-label="`${t('common.delete')} ${f.name}`" @click="removeFile(f)">{{ t('common.delete') }}</button>
          </div>
        </div>
      </div>
    </div>
  </LoadState>
</template>

<style scoped>
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(22rem, 100%), 1fr)); gap: 1rem; }
</style>
