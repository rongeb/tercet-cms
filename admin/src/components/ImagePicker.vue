<script setup lang="ts">
import { shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useLibrary } from '../composables/useLibrary.ts'
import { useMessage } from '../composables/useMessage.ts'
import type { LibraryFile } from '../types.ts'
import BaseModal from './BaseModal.vue'

const { t } = useI18n()
const { open, finish, images } = useLibrary()
const { report } = useMessage()
const files = shallowRef<LibraryFile[] | null>(null)

watch(open, async (isOpen) => {
  files.value = null
  if (!isOpen) return
  try { files.value = await images() } catch (error) { report(error); finish(null) }
})
</script>

<template>
  <BaseModal v-if="open" :title="t('files.pickTitle')" size="modal-lg" @close="finish(null)">
    <p v-if="!files">{{ t('app.loading') }}</p>
    <p v-else-if="!files.length">{{ t('files.noImage') }}</p>
    <div v-else class="grid">
      <button v-for="f in files" :key="f.id" type="button" class="btn btn-light choice" @click="finish(f)">
        <img :src="f.preview" alt="" loading="lazy" class="image"><span class="d-block small text-truncate">{{ f.label || f.name }}</span>
      </button>
    </div>
  </BaseModal>
</template>

<style scoped>
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr)); gap: .75rem; }
.choice { min-width: 0; }
.image { width: 100%; height: 6rem; object-fit: contain; }
</style>
