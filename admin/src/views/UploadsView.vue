<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { api } from '../api.ts'
import LoadState from '../components/LoadState.vue'
import PageHeader from '../components/PageHeader.vue'
import { useDelete } from '../composables/useDelete.ts'
import { useFormat } from '../composables/useFormat.ts'
import { useLoad } from '../composables/useLoad.ts'
import { useNotify } from '../composables/useNotify.ts'
import { useSubmit } from '../composables/useSubmit.ts'
import type { MemberFile } from '../types.ts'

const { t } = useI18n()
const { date } = useFormat()
const route = useRoute()
const notify = useNotify()
const remove = useDelete()
const { busy, submit } = useSubmit()
const status = computed(() => (route.query.status === 'validated' ? 'validated' : 'waiting'))
const { data, error, reload } = useLoad(() => api.get<{ files: MemberFile[] }>(`/uploads?status=${status.value}`))
watch(status, () => { if (route.name === 'uploads') void reload() })

// A rotated image keeps its address: the number forces it to reload.
const version = shallowRef(0)
async function turn(file: MemberFile, action: 'left' | 'right' | 'restore') {
  let changed = false
  if (!(await submit(async () => { changed = (await api.post<{ changed: boolean }>(`/uploads/${file.id}/image`, { action })).changed }))) return
  version.value++
  notify.success(t(!changed ? 'uploads.unchanged' : action === 'restore' ? 'uploads.restored' : 'uploads.rotated'))
}
async function comment(file: MemberFile, event: Event) {
  const body = Object.fromEntries(new FormData(event.target as HTMLFormElement))
  if (await submit(() => api.put(`/uploads/${file.id}/comment`, body))) notify.success(t('common.saved'))
}
async function validate(file: MemberFile) {
  if (!(await submit(() => api.post(`/uploads/${file.id}/validate`)))) return
  notify.success(t('uploads.validatedDone'))
  await reload()
}
async function refuse(file: MemberFile) { if (await remove(`/uploads/${file.id}`, file.original_name)) await reload() }
</script>

<template>
  <PageHeader :title="t('uploads.title')" />
  <ul class="nav nav-pills mb-3">
    <li v-for="s in (['waiting', 'validated'] as const)" :key="s" class="nav-item"><RouterLink class="nav-link" :class="{ active: s === status }" :aria-current="s === status ? 'page' : undefined" :to="{ query: { status: s } }">{{ t(`uploads.${s}`) }}</RouterLink></li>
  </ul>
  <LoadState :ready="!!data" :error="error" @retry="reload">
    <p v-if="!data!.files.length">{{ t('uploads.none') }}</p>
    <div v-for="f in data!.files" :key="f.id" class="card mb-3">
      <div class="card-body d-flex flex-wrap gap-3">
        <img class="admin-thumb" :src="f.rotatable ? `${f.preview}?v=${version}` : f.preview" alt="">
        <div class="flex-grow-1 admin-min0">
          <a class="admin-cell" :href="`/admin/api/uploads/${f.id}/download`">{{ f.original_name }}</a>
          <div class="small text-secondary">{{ [`${f.author} ${f.email}`.trim(), f.space, date(f.created_at)].filter(Boolean).join(' · ') }}</div>
          <form class="d-flex gap-2 my-2" @submit.prevent="comment(f, $event)">
            <input class="form-control form-control-sm" name="comment" :value="f.comment" maxlength="2000" :placeholder="t('uploads.comment')" :aria-label="t('uploads.commentOf', { name: f.original_name })">
            <button class="btn btn-sm btn-outline-secondary text-nowrap">{{ t('uploads.saveComment') }}</button>
          </form>
          <div class="d-flex flex-wrap gap-2">
            <button v-if="status === 'waiting'" type="button" class="btn btn-sm btn-primary" :disabled="busy" @click="validate(f)">{{ t('uploads.validate') }}</button>
            <template v-if="f.rotatable"><button v-for="a in (['left', 'right', 'restore'] as const)" :key="a" type="button" class="btn btn-sm btn-outline-secondary" :disabled="busy" @click="turn(f, a)">{{ t(`uploads.${a}`) }}</button></template>
            <button type="button" class="btn btn-sm btn-outline-danger" @click="refuse(f)">{{ t(status === 'waiting' ? 'uploads.refuse' : 'common.delete') }}</button>
          </div>
        </div>
      </div>
    </div>
  </LoadState>
</template>
