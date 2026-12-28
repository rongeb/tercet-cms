<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import PageHeader from '../components/PageHeader.vue'

const { t } = useI18n()
</script>

<template>
  <PageHeader :title="t('notFound.title')" />
  <RouterLink to="/">{{ t('notFound.back') }}</RouterLink>
</template>
