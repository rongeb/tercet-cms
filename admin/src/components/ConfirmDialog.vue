<script setup lang="ts">
import { useConfirm } from '../composables/useConfirm.ts'
import BaseModal from './BaseModal.vue'

const { question, reply } = useConfirm()
</script>

<template>
  <BaseModal v-if="question" :title="question.title" @close="reply(false)">
    <p v-if="question.warning" class="alert alert-warning">{{ question.warning }}</p>
    <p class="mb-0">{{ question.text }}</p>
    <template #footer>
      <button type="button" class="btn btn-outline-secondary" @click="reply(false)">{{ question.refuse }}</button>
      <button type="button" class="btn" :class="question.danger ? 'btn-danger' : 'btn-primary'" @click="reply(true)">{{ question.accept }}</button>
    </template>
  </BaseModal>
</template>
