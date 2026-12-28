<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import ImageInput from './ImageInput.vue'

const { name, rows = 0, range, help = '', error = '' } = defineProps<{ name: string; label: string; rows?: number; range?: [number, number]; help?: string; error?: string; image?: boolean }>()
const value = defineModel<string>({ required: true })
const { t } = useI18n()
const length = computed(() => value.value.trim().length)
const describedBy = computed(() => [error && `${name}-error`, (range || help) && `${name}-help`].filter(Boolean).join(' ') || undefined)
</script>

<template>
  <div class="mb-3">
    <label class="form-label" :for="name">{{ label }}</label>
    <ImageInput v-if="image" :id="name" v-model="value" :invalid="!!error" />
    <textarea v-else-if="rows" :id="name" v-model="value" class="form-control" :class="{ 'is-invalid': error }" :rows="rows" :aria-describedby="describedBy" />
    <input v-else :id="name" v-model="value" class="form-control" :class="{ 'is-invalid': error }" :aria-describedby="describedBy">
    <div v-if="error" :id="`${name}-error`" class="invalid-feedback d-block">{{ error }}</div>
    <div v-if="range || help" :id="`${name}-help`" class="form-text">
      <div v-if="range">{{ t('common.characters', { n: length, min: range[0], max: range[1] }, length) }}</div>
      <div v-if="help">{{ help }}</div>
    </div>
  </div>
</template>
