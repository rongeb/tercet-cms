<script setup lang="ts">
import { shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api.ts'
import { useConfirm } from '../composables/useConfirm.ts'
import { useLoad } from '../composables/useLoad.ts'
import { useMessage } from '../composables/useMessage.ts'
import { useNotify } from '../composables/useNotify.ts'
import LoadState from './LoadState.vue'

interface Linked { provider: string; label: string; linked_at: string; last_login_at: string | null }

/** A user's record: link to send them, and Google or Microsoft accounts already linked. */
const { id } = defineProps<{ id: string }>()
const { t, d } = useI18n()
const { confirm } = useConfirm()
const { report } = useMessage()
const notify = useNotify()
const { data, error, reload } = useLoad(() => api.get<{ identities: Linked[]; invitation: string | null }>(`/users/${id}/identities`))
const link = shallowRef('')
const busy = shallowRef(false)
const field = useTemplateRef<HTMLInputElement>('field')
const moment = (value: string) => d(new Date(value), { dateStyle: 'medium', timeStyle: 'short' })
const nameOf = (provider: string) => t(`identity.providers.${provider}`)

async function run(action: () => Promise<unknown>) {
  if (busy.value) return
  busy.value = true
  try { await action(); await reload() } catch (problem) { report(problem) } finally { busy.value = false }
}
const create = () => run(async () => { link.value = (await api.post<{ url: string }>(`/users/${id}/invitation`)).url })
const revoke = () => run(async () => { await api.remove(`/users/${id}/invitation`); link.value = '' })
async function copy() {
  try { await navigator.clipboard.writeText(link.value); notify.success(t('identity.copied')) } catch { field.value?.select() }
}
async function unlink({ provider }: Linked) {
  if (await confirm({ title: t('identity.unlinkTitle', { provider: nameOf(provider) }), text: t('identity.unlinkText'), accept: t('identity.unlink'), refuse: t('common.cancel'), danger: true })) {
    await run(() => api.remove(`/users/${id}/identities/${provider}`))
  }
}
</script>

<template>
  <section class="mt-5 admin-narrow" aria-labelledby="sign-in-title">
    <h2 id="sign-in-title" class="h5">{{ t('identity.title') }}</h2>
    <LoadState :ready="!!data" :error="error" @retry="reload">
      <ul v-if="data!.identities.length" class="list-group mb-3">
        <li v-for="one in data!.identities" :key="one.provider" class="list-group-item d-flex flex-wrap align-items-center gap-2">
          <span class="me-auto"><strong>{{ nameOf(one.provider) }}</strong> {{ one.label }}<br><small class="text-secondary">{{ t('identity.linkedAt', { date: moment(one.linked_at) }) }}</small></span>
          <button type="button" class="btn btn-sm btn-outline-danger" :disabled="busy" :aria-label="t('identity.unlinkTitle', { provider: nameOf(one.provider) })" @click="unlink(one)">{{ t('identity.unlink') }}</button>
        </li>
      </ul>
      <p v-else>{{ t('identity.none') }}</p>
      <template v-if="link">
        <label class="form-label" for="invitation-link">{{ t('identity.link') }}</label>
        <div class="input-group">
          <input id="invitation-link" ref="field" class="form-control font-monospace" :value="link" readonly aria-describedby="invitation-help" @focus="field?.select()">
          <button type="button" class="btn btn-primary" @click="copy">{{ t('identity.copy') }}</button>
        </div>
        <p id="invitation-help" class="form-text">{{ t('identity.linkHelp') }}</p>
      </template>
      <p v-if="data!.invitation" class="form-text">{{ t('identity.pending', { date: moment(data!.invitation) }) }}</p>
      <div class="d-flex flex-wrap gap-2">
        <button type="button" class="btn btn-outline-primary" :disabled="busy" @click="create">{{ data!.invitation ? t('identity.recreate') : t('identity.create') }}</button>
        <button v-if="data!.invitation" type="button" class="btn btn-outline-secondary" :disabled="busy" @click="revoke">{{ t('identity.revoke') }}</button>
      </div>
    </LoadState>
  </section>
</template>
