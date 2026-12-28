<script setup lang="ts">
import { onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api.ts'
import { useLibrary } from '../composables/useLibrary.ts'
import { createEditor, type HtmlEditorHandle } from '../editor.ts'

const { id, label } = defineProps<{ id: string; label: string }>()
const html = defineModel<string>({ required: true })

const { t, locale } = useI18n()
const { pick } = useLibrary()
const area = useTemplateRef<HTMLTextAreaElement>('area')
const failed = shallowRef(false)
let editor: HtmlEditorHandle | undefined
let closed = false

async function open() {
  const templates = await api.get<{ templates: { label: string; html: string }[] }>('/editor/templates').then((r) => r.templates, () => [])
  if (closed) return
  try {
    editor = createEditor(area.value!, {
      html: html.value, locale: locale.value, label, templates, pick,
      texts: { library: t('editor.library'), templates: t('editor.templates'), noTemplate: t('editor.noTemplate') },
      onChange: (value) => { html.value = value },
    })
  } catch (error) {
    console.error(error)
    failed.value = true
  }
}
onMounted(open)
watch(html, (value) => editor?.set(value))
onBeforeUnmount(() => { closed = true; editor?.destroy() })
</script>

<template>
  <p v-if="failed" class="form-text text-danger">{{ t('editor.failed') }}</p>
  <textarea :id="id" ref="area" v-model="html" class="form-control font-monospace" rows="14" spellcheck="false" />
</template>
