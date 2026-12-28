<script setup lang="ts" generic="T extends object">
import { nextTick, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

const { id, empty } = defineProps<{ id: string; label: string; addLabel: string; empty: T; max: number; error?: string }>()
const rows = defineModel<T[]>({ required: true })
const { t } = useI18n()
const root = useTemplateRef<HTMLElement>('root')

async function add() {
  rows.value = [...rows.value, { ...empty }]
  await nextTick()
  root.value?.querySelector<HTMLElement>('.row-item:last-of-type input')?.focus()
}
const remove = (index: number) => { rows.value = rows.value.filter((_, i) => i !== index); root.value?.focus() }
const update = (index: number, change: Partial<T>) => { rows.value = rows.value.map((row, i) => (i === index ? { ...row, ...change } : row)) }
</script>

<template>
  <fieldset :id="id" ref="root" class="mb-4" tabindex="-1">
    <legend class="fs-6 fw-semibold">{{ label }}</legend>
    <div v-if="error" class="invalid-feedback d-block mb-2">{{ error }}</div>
    <div v-for="(row, i) in rows" :key="i" class="row-item border rounded p-3 mb-2">
      <slot :row="row" :index="i" :update="(change: Partial<T>) => update(i, change)" />
      <button type="button" class="btn btn-sm btn-outline-danger mt-2" :aria-label="t('seo.removeRow', { n: i + 1 })" @click="remove(i)">{{ t('files.clear') }}</button>
    </div>
    <button v-if="rows.length < max" type="button" class="btn btn-sm btn-outline-secondary" @click="add">{{ addLabel }}</button>
  </fieldset>
</template>
