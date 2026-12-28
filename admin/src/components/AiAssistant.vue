<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api.ts'
import { useMessage } from '../composables/useMessage.ts'
import type { Faq, SeoValues, Suggestion } from '../types.ts'

type TextField = 'title' | 'description' | 'summary' | 'og_title' | 'og_description'
const { pageId, visible, values } = defineProps<{ pageId: number; visible: boolean; values: SeoValues }>()
const emit = defineEmits<{ text: [field: TextField, value: string]; question: [value: Faq] }>()

const FIELDS: TextField[] = ['title', 'description', 'summary', 'og_title', 'og_description']
const { t } = useI18n()
const { describe } = useMessage()
const busy = shallowRef(false)
const problem = shallowRef('')
const status = shallowRef('')
const suggestion = shallowRef<Suggestion | null>(null)
const handled = shallowRef<string[]>([])

interface Proposal { key: string; label: string; now: string | null; value: string; use: () => void }
const proposals = computed<Proposal[]>(() => {
  const s = suggestion.value
  if (!s) return []
  const texts = FIELDS.filter((f) => s[f] && s[f] !== values[f]).map((f): Proposal => ({ key: f, label: t(`seo.fields.${f}`), now: values[f], value: s[f], use: () => emit('text', f, s[f]) }))
  const questions = s.faq.map((q, i): Proposal => ({ key: `faq${i}`, label: q.question, now: null, value: q.answer, use: () => emit('question', q) }))
  return [...texts, ...questions].filter((p) => !handled.value.includes(p.key))
})

async function ask() {
  busy.value = true
  problem.value = status.value = ''
  try {
    const result = await api.post<{ suggestion: Suggestion }>(`/seo/pages/${pageId}/suggestions`)
    suggestion.value = result.suggestion
    handled.value = []
  } catch (error) { problem.value = describe(error) } finally { busy.value = false }
}
function settle(p: Proposal, use: boolean) {
  if (use) p.use()
  handled.value = [...handled.value, p.key]
  status.value = use ? t('seo.ai.accepted') : ''
}
</script>

<template>
  <section class="border rounded p-3 mb-4" aria-labelledby="ai-title">
    <h2 id="ai-title" class="h5">{{ t('seo.ai.title') }}</h2>
    <p class="mb-2">{{ t('seo.ai.intro') }}</p>
    <p v-if="!visible" class="alert alert-warning py-2">{{ t('seo.ai.draftWarning') }}</p>
    <button type="button" class="btn btn-outline-primary" :disabled="busy" @click="ask">
      <span v-if="busy" class="spinner-border spinner-border-sm me-1" aria-hidden="true" />{{ t(busy ? 'seo.ai.asking' : suggestion ? 'seo.ai.askAgain' : 'seo.ai.ask') }}
    </button>
    <p v-if="problem" class="alert alert-danger py-2 mt-3 mb-0" role="alert">{{ problem }}</p>
    <p class="mt-2 mb-0" role="status">{{ status }}</p>
    <template v-if="suggestion">
      <p class="small text-secondary mt-2">{{ t('seo.ai.verify') }}</p>
      <p v-if="!proposals.length" class="mb-0">{{ t('seo.ai.done') }}</p>
      <div v-for="p in proposals" :key="p.key" class="border-top py-3">
        <strong>{{ p.label }}</strong>
        <div v-if="p.now !== null" class="small text-secondary admin-cell">{{ t('seo.ai.current') }} {{ p.now || t('seo.ai.emptyValue') }}</div>
        <p class="my-2 admin-cell">{{ p.value }}</p>
        <button type="button" class="btn btn-sm btn-primary me-2" :aria-label="t('seo.ai.acceptOf', { field: p.label })" @click="settle(p, true)">{{ t('seo.ai.accept') }}</button>
        <button type="button" class="btn btn-sm btn-outline-secondary" :aria-label="t('seo.ai.ignoreOf', { field: p.label })" @click="settle(p, false)">{{ t('seo.ai.ignore') }}</button>
      </div>
      <template v-if="suggestion.advice.length">
        <h3 class="h6 border-top pt-3">{{ t('seo.ai.advice') }}</h3>
        <ul class="mb-0"><li v-for="a in suggestion.advice" :key="a" class="admin-cell">{{ a }}</li></ul>
      </template>
    </template>
  </section>
</template>
