<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useLibrary } from '../composables/useLibrary.ts'

defineProps<{ id: string; invalid?: boolean }>()
const value = defineModel<string>({ required: true })
const { t } = useI18n()
const { pick } = useLibrary()
// Only the site's images are shown: an external address would tell a third party about the visit.
const preview = computed(() => (/^\/(?!\/)/.test(value.value) ? value.value : ''))

async function choose() {
  const file = await pick()
  if (file) value.value = file.url
}
</script>

<template>
  <div class="d-flex gap-2 align-items-center">
    <img v-if="preview" :src="preview" alt="" class="thumb">
    <input :id="id" v-model="value" class="form-control" :class="{ 'is-invalid': invalid }" placeholder="/filesbank/…">
    <button type="button" class="btn btn-outline-secondary text-nowrap" @click="choose">{{ t('files.pick') }}</button>
  </div>
</template>

<style scoped>
.thumb { width: 38px; height: 38px; object-fit: cover; border-radius: .25rem; flex: none; }
</style>
