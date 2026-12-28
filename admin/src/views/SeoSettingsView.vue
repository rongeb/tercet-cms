<script setup lang="ts">
import { computed, reactive, toRaw } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api.ts'
import LoadState from '../components/LoadState.vue'
import PageHeader from '../components/PageHeader.vue'
import SeoInput from '../components/SeoInput.vue'
import { useLoad } from '../composables/useLoad.ts'
import { useNotify } from '../composables/useNotify.ts'
import { useSubmit } from '../composables/useSubmit.ts'
import { useUnsaved } from '../composables/useUnsaved.ts'
import { session } from '../session.ts'
import type { Bot } from '../types.ts'

const TEXTS = { site_name: '', site_description: '', lang: '', default_og_image: '', org_name: '', org_logo: '', org_phone: '', org_email: '', org_address: '', same_as: '' }
type Values = typeof TEXTS & { org_type: string; indexable: boolean; llms_enabled: boolean; ai_enabled: boolean; allowed_bots: string[] }

const { t } = useI18n()
const notify = useNotify()
const { busy, submit, errorOf } = useSubmit()
const form = reactive<Values>({ ...TEXTS, org_type: 'Organization', indexable: true, llms_enabled: false, ai_enabled: false, allowed_bots: [] })
const { markSaved } = useUnsaved(() => form)
const { data, error, reload } = useLoad(
  () => api.get<{ values: Values; orgTypes: string[]; bots: Bot[]; ai: { available: boolean; limit: number; used: number } }>('/seo/settings'),
  ({ values }) => { Object.assign(form, structuredClone(values)); markSaved() },
)
const botGroups = computed(() => ([['search', 'botsSearch'], ['training', 'botsTraining']] as const).map(([use, label]) => ({ label, bots: data.value?.bots.filter((b) => b.use === use) ?? [] })))
const aiLocked = computed(() => !session.isAdmin.value || !data.value?.ai.available)

async function save() {
  if (!(await submit(() => api.put('/seo/settings', toRaw(form))))) return
  await reload()
  notify.success(t('common.saved'))
}
</script>

<template>
  <PageHeader :title="t('seo.settings.title')"><RouterLink class="btn btn-outline-secondary" to="/seo">{{ t('seo.title') }}</RouterLink></PageHeader>
  <LoadState :ready="!!data" :error="error" @retry="reload">
    <form class="admin-text" novalidate @submit.prevent="save">
      <h2 class="h5">{{ t('seo.settings.site') }}</h2>
      <SeoInput v-model="form.site_name" name="site_name" :label="t('seo.settings.site_name')" :error="errorOf('site_name')" />
      <SeoInput v-model="form.site_description" name="site_description" :rows="3" :label="t('seo.settings.site_description')" :error="errorOf('site_description')" />
      <SeoInput v-model="form.lang" name="lang" :label="t('seo.settings.lang')" :help="t('seo.settings.langHelp')" :error="errorOf('lang')" />
      <SeoInput v-model="form.default_og_image" name="default_og_image" image :label="t('seo.settings.default_og_image')" :error="errorOf('default_og_image')" />
      <div class="form-check"><input id="indexable" v-model="form.indexable" class="form-check-input" type="checkbox"><label class="form-check-label" for="indexable">{{ t('seo.settings.indexable') }}</label></div>
      <div class="form-check mb-4"><input id="llms_enabled" v-model="form.llms_enabled" class="form-check-input" type="checkbox"><label class="form-check-label" for="llms_enabled">{{ t('seo.settings.llms_enabled') }}</label></div>

      <h2 class="h5">{{ t('seo.settings.organisation') }}</h2>
      <div class="mb-3"><label class="form-label" for="org_type">{{ t('seo.settings.org_type') }}</label>
        <select id="org_type" v-model="form.org_type" class="form-select"><option v-for="type in data!.orgTypes" :key="type">{{ type }}</option></select></div>
      <SeoInput v-model="form.org_name" name="org_name" :label="t('seo.settings.org_name')" :error="errorOf('org_name')" />
      <SeoInput v-model="form.org_logo" name="org_logo" image :label="t('seo.settings.org_logo')" :error="errorOf('org_logo')" />
      <SeoInput v-model="form.org_phone" name="org_phone" :label="t('seo.settings.org_phone')" :error="errorOf('org_phone')" />
      <SeoInput v-model="form.org_email" name="org_email" :label="t('seo.settings.org_email')" :error="errorOf('org_email')" />
      <SeoInput v-model="form.org_address" name="org_address" :label="t('seo.settings.org_address')" :error="errorOf('org_address')" />
      <SeoInput v-model="form.same_as" name="same_as" :rows="3" :label="t('seo.settings.same_as')" :help="t('seo.settings.sameAsHelp')" :error="errorOf('same_as')" />

      <h2 class="h5 mt-4">{{ t('seo.settings.bots') }}</h2>
      <p class="text-secondary">{{ t('seo.settings.botsHelp') }}</p>
      <fieldset v-for="g in botGroups" :key="g.label" class="mb-3">
        <legend class="fs-6 fw-semibold">{{ t(`seo.settings.${g.label}`) }}</legend>
        <div v-for="b in g.bots" :key="b.agent" class="form-check"><input :id="b.agent" v-model="form.allowed_bots" class="form-check-input" type="checkbox" :value="b.agent"><label class="form-check-label" :for="b.agent">{{ b.agent }} <span class="text-secondary">({{ b.visit ? t('seo.settings.botVisit', { owner: b.owner }) : b.owner }})</span></label></div>
      </fieldset>

      <h2 class="h5 mt-4">{{ t('seo.settings.ai') }}</h2>
      <p class="text-secondary">{{ t('seo.settings.aiHelp') }}</p>
      <div class="form-check"><input id="ai_enabled" v-model="form.ai_enabled" class="form-check-input" type="checkbox" :disabled="aiLocked" aria-describedby="ai-help"><label class="form-check-label" for="ai_enabled">{{ t('seo.settings.aiEnabled') }}</label></div>
      <p id="ai-help" class="form-text mb-4">{{ !data!.ai.available ? t('seo.settings.aiMissing') : [t('seo.settings.aiUsage', { used: data!.ai.used, limit: data!.ai.limit }), session.isAdmin.value ? '' : t('seo.settings.aiAdminOnly')].join(' ') }}</p>
      <button class="btn btn-primary" :disabled="busy">{{ t('common.save') }}</button>
    </form>
  </LoadState>
</template>
