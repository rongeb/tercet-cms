<script setup lang="ts">
import { computed, reactive, toRaw } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api.ts'
import AiAssistant from '../components/AiAssistant.vue'
import CheckList from '../components/CheckList.vue'
import LoadState from '../components/LoadState.vue'
import PageHeader from '../components/PageHeader.vue'
import RepeatRows from '../components/RepeatRows.vue'
import ScoreBadge from '../components/ScoreBadge.vue'
import SeoInput from '../components/SeoInput.vue'
import { useLoad } from '../composables/useLoad.ts'
import { useNotify } from '../composables/useNotify.ts'
import { useSubmit } from '../composables/useSubmit.ts'
import { useUnsaved } from '../composables/useUnsaved.ts'
import type { SeoPage, SeoValues } from '../types.ts'

const { id } = defineProps<{ id: string }>()
const { t } = useI18n()
const notify = useNotify()
const { busy, submit, errorOf } = useSubmit()
const form = reactive<SeoValues>({ title: '', description: '', canonical_url: '', noindex: false, og_title: '', og_description: '', og_image: '', schema_type: 'WebPage', author: '', summary: '', in_llms: true, faq: [], sources: [], metas: '' })
const { markSaved } = useUnsaved(() => form)
const { data, error, reload } = useLoad(() => api.get<SeoPage>(`/seo/pages/${id}`), ({ values }) => { Object.assign(form, structuredClone(values)); markSaved() })

const checks = (area: 'seo' | 'geo') => data.value!.result.checks.filter((c) => c.area === area)
const preview = computed(() => ({ title: form.title.trim() || data.value?.head.title, description: form.description.trim() || data.value?.head.description }))

async function save() {
  if (!(await submit(() => api.put(`/seo/pages/${id}`, toRaw(form))))) return
  await reload()
  notify.success(t('seo.savedScores'))
}
</script>

<template>
  <PageHeader :title="`SEO – ${data?.page.title ?? ''}`">
    <a class="btn btn-outline-secondary" :href="`/admin/seo/preview/${id}`" target="_blank" rel="noopener">{{ t('seo.pagePreview') }}</a>
    <RouterLink class="btn btn-outline-secondary" :to="`/pages/${id}/history`">{{ t('history.title') }}</RouterLink>
    <RouterLink class="btn btn-outline-secondary" to="/seo">{{ t('seo.title') }}</RouterLink>
  </PageHeader>
  <LoadState :ready="!!data" :error="error" @retry="reload">
    <div class="row g-4">
      <div class="col-xl-7">
        <AiAssistant v-if="data!.ai" :page-id="data!.page.id" :visible="data!.page.visible" :values="form" @text="(field, value) => { form[field] = value }" @question="(q) => { form.faq = [...form.faq, q] }" />
        <form novalidate @submit.prevent="save">
          <h2 class="h5">{{ t('seo.searchResult') }}</h2>
          <div class="result border rounded p-3 mb-3" :aria-label="t('seo.googlePreview')" role="group">
            <div class="result-url admin-cell">{{ data!.head.canonical }}</div><div class="result-title">{{ preview.title }}</div><div class="result-text">{{ preview.description }}</div>
          </div>
          <SeoInput v-model="form.title" name="title" :label="t('seo.fields.title')" :range="[30, 60]" :error="errorOf('title')" />
          <SeoInput v-model="form.description" name="description" :label="t('seo.fields.description')" :rows="3" :range="[70, 160]" :error="errorOf('description')" />

          <h2 class="h5 mt-4">{{ t('seo.answers') }}</h2>
          <p class="text-secondary">{{ t('seo.answersHelp') }}</p>
          <SeoInput v-model="form.summary" name="summary" :label="t('seo.fields.summary')" :rows="4" :range="[80, 400]" :help="t('seo.help.summary')" :error="errorOf('summary')" />
          <RepeatRows id="faq" v-slot="{ row, index, update }" v-model="form.faq" :label="t('seo.fields.faq')" :add-label="t('seo.addQuestion')" :empty="{ question: '', answer: '' }" :max="30" :error="errorOf('faq')">
            <label class="form-label" :for="`question-${index}`">{{ t('seo.question') }}</label>
            <input :id="`question-${index}`" class="form-control mb-2" maxlength="300" :value="row.question" @input="update({ question: ($event.target as HTMLInputElement).value })">
            <label class="form-label" :for="`answer-${index}`">{{ t('seo.answer') }}</label>
            <textarea :id="`answer-${index}`" class="form-control" rows="3" maxlength="2000" :value="row.answer" @input="update({ answer: ($event.target as HTMLTextAreaElement).value })" />
          </RepeatRows>
          <RepeatRows id="sources" v-slot="{ row, index, update }" v-model="form.sources" :label="t('seo.fields.sources')" :add-label="t('seo.addSource')" :empty="{ title: '', url: '' }" :max="30" :error="errorOf('sources')">
            <label class="form-label" :for="`source-title-${index}`">{{ t('seo.sourceTitle') }}</label>
            <input :id="`source-title-${index}`" class="form-control mb-2" maxlength="300" :value="row.title" @input="update({ title: ($event.target as HTMLInputElement).value })">
            <label class="form-label" :for="`source-url-${index}`">{{ t('seo.sourceUrl') }}</label>
            <input :id="`source-url-${index}`" class="form-control" type="url" maxlength="512" placeholder="https://" :value="row.url" @input="update({ url: ($event.target as HTMLInputElement).value })">
          </RepeatRows>
          <SeoInput v-model="form.author" name="author" :label="t('seo.fields.author')" :error="errorOf('author')" />
          <div class="mb-3 admin-narrow"><label class="form-label" for="schema_type">{{ t('seo.fields.schema_type') }}</label>
            <select id="schema_type" v-model="form.schema_type" class="form-select"><option v-for="type in data!.pageTypes" :key="type">{{ type }}</option></select></div>

          <details class="mb-4">
            <summary class="mb-3">{{ t('seo.advanced') }}</summary>
            <SeoInput v-model="form.og_image" name="og_image" image :label="t('seo.fields.og_image')" :help="t('seo.help.og_image')" :error="errorOf('og_image')" />
            <SeoInput v-model="form.og_title" name="og_title" :label="t('seo.fields.og_title')" :help="t('seo.help.og_title')" :error="errorOf('og_title')" />
            <SeoInput v-model="form.og_description" name="og_description" :rows="2" :label="t('seo.fields.og_description')" :help="t('seo.help.og_description')" :error="errorOf('og_description')" />
            <SeoInput v-model="form.canonical_url" name="canonical_url" :label="t('seo.fields.canonical_url')" :help="t('seo.help.canonical_url')" :error="errorOf('canonical_url')" />
            <SeoInput v-model="form.metas" name="metas" :rows="3" :label="t('seo.fields.metas')" :help="t('seo.help.metas')" :error="errorOf('metas')" />
            <div class="form-check"><input id="in_llms" v-model="form.in_llms" class="form-check-input" type="checkbox"><label class="form-check-label" for="in_llms">{{ t('seo.fields.in_llms') }}</label></div>
            <div class="form-check"><input id="noindex" v-model="form.noindex" class="form-check-input" type="checkbox"><label class="form-check-label" for="noindex">{{ t('seo.fields.noindex') }}</label></div>
          </details>
          <button class="btn btn-primary" :disabled="busy">{{ t('seo.saveScores') }}</button>
        </form>
      </div>
      <div class="col-xl-5">
        <section v-for="area in (['seo', 'geo'] as const)" :key="area" class="mb-4">
          <h2 class="h5">{{ area.toUpperCase() }} <ScoreBadge :area="area === 'seo' ? 'SEO' : 'GEO'" :value="data!.result[area]" /></h2>
          <CheckList :checks="checks(area)" />
        </section>
      </div>
    </div>
  </LoadState>
</template>

<style scoped>
.result { max-width: 40rem; }
.result-url { font-size: .85rem; color: #4d5156; }
.result-title { font-size: 1.25rem; line-height: 1.3; color: #1a0dab; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.result-text { font-size: .9rem; color: #4d5156; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
</style>
