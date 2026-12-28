<script setup lang="ts">
defineProps<{ title: string; intro?: string }>()
</script>

<template>
  <div class="d-flex flex-wrap justify-content-between align-items-start gap-3 mb-3">
    <div>
      <h1 class="h3 mb-1">{{ title }}</h1>
      <p v-if="intro" class="text-secondary admin-text mb-0">{{ intro }}</p>
    </div>
    <div v-if="$slots.default" class="d-flex flex-wrap gap-2"><slot /></div>
  </div>
</template>
