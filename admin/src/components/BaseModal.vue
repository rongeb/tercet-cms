<script setup lang="ts">
import Modal from 'bootstrap/js/dist/modal'
import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

const { title, size = '' } = defineProps<{ title: string; size?: '' | 'modal-lg' }>()
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const root = useTemplateRef<HTMLElement>('root')
let modal: Modal | undefined

// Shown as long as the component exists. Bootstrap handles the focus, the Escape key and the backdrop.
onMounted(() => {
  modal = new Modal(root.value!)
  root.value!.addEventListener('hidden.bs.modal', () => emit('close'))
  modal.show()
})
onBeforeUnmount(() => {
  // Removed without animation: the component disappears before a fade effect could end.
  root.value?.classList.remove('fade')
  modal?.hide()
  modal?.dispose()
})
</script>

<template>
  <div ref="root" class="modal" tabindex="-1" aria-labelledby="modal-title" aria-hidden="true">
    <div class="modal-dialog modal-dialog-scrollable" :class="size">
      <div class="modal-content">
        <div class="modal-header">
          <h2 id="modal-title" class="modal-title fs-5">{{ title }}</h2>
          <button type="button" class="btn-close" data-bs-dismiss="modal" :aria-label="t('app.close')" />
        </div>
        <div class="modal-body"><slot /></div>
        <div v-if="$slots.footer" class="modal-footer"><slot name="footer" /></div>
      </div>
    </div>
  </div>
</template>
