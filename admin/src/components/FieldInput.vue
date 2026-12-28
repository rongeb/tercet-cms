<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'
import { useI18n } from 'vue-i18n'
import type { FieldDef, Option } from '../types.ts'
import ImageInput from './ImageInput.vue'

const HtmlEditor = defineAsyncComponent(() => import('./HtmlEditor.vue'))

const { field, resource, readonly = false, error = '' } = defineProps<{ field: FieldDef; resource: string; readonly?: boolean; error?: string }>()
const value = defineModel<string | number | boolean | null>({ required: true })

const { t } = useI18n()
const label = computed(() => t(`resources.${resource}.fields.${field.name}`))
const help = computed(() => (field.help ? t(`resources.${resource}.help.${field.name}`) : ''))
const wide = computed(() => ['html', 'gps', 'textarea'].includes(field.type))
const optionLabel = (o: Option) => o.label ?? t(`options.${field.name}.${o.value}`)
const text = computed({ get: () => String(value.value ?? ''), set: (v) => { value.value = v } })
const describedBy = computed(() => [error && `${field.name}-error`, help.value && `${field.name}-help`].filter(Boolean).join(' ') || undefined)
</script>

<template>
  <div v-if="field.type === 'checkbox'" class="form-check mb-3">
    <input :id="field.name" v-model="value" class="form-check-input" type="checkbox" :disabled="readonly">
    <label class="form-check-label" :for="field.name">{{ label }}</label>
  </div>
  <div v-else class="mb-3" :class="{ 'admin-narrow': !wide }">
    <label class="form-label" :for="field.name">{{ label }}</label>
    <select v-if="field.type === 'select'" :id="field.name" v-model="value" class="form-select" :class="{ 'is-invalid': error }" :disabled="readonly" :aria-describedby="describedBy">
      <option v-if="!field.options?.some((o) => o.value === value)" :value="value" disabled>{{ t('common.choose') }}</option>
      <option v-for="o in field.options" :key="o.value" :value="o.value">{{ optionLabel(o) }}</option>
    </select>
    <HtmlEditor v-else-if="field.type === 'html'" :id="field.name" v-model="text" :label="label" />
    <textarea v-else-if="field.type === 'textarea' || field.type === 'gps'" :id="field.name" v-model="text" class="form-control" :class="{ 'is-invalid': error, 'font-monospace': field.type === 'gps' }" :rows="field.type === 'gps' ? 5 : 8" :readonly="readonly" :aria-describedby="describedBy" />
    <ImageInput v-else-if="field.type === 'image'" :id="field.name" v-model="text" :invalid="!!error" />
    <input v-else :id="field.name" v-model="value" class="form-control" :class="{ 'is-invalid': error }" :type="field.type" :readonly="readonly" :autocomplete="field.type === 'password' ? 'new-password' : 'off'" :aria-describedby="describedBy">
    <div v-if="error" :id="`${field.name}-error`" class="invalid-feedback d-block">{{ error }}</div>
    <div v-if="help" :id="`${field.name}-help`" class="form-text">{{ help }}</div>
  </div>
</template>
