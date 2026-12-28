<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import AppShell from './components/AppShell.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import ImagePicker from './components/ImagePicker.vue'
import LoadState from './components/LoadState.vue'
import NoticeList from './components/NoticeList.vue'
import { startup } from './startup.ts'

const { t } = useI18n()
const route = useRoute()
const { failure } = startup
// Going from "new" to a saved item, or from one list to another, starts from a fresh screen.
const screen = computed(() => route.path)
</script>

<template>
  <div v-if="failure" class="container py-4"><LoadState :ready="false" :error="t(`startup.${failure}`)" @retry="startup.retry" /></div>
  <RouterView v-slot="{ Component }">
    <component :is="Component" v-if="route.meta.public || route.meta.open" />
    <AppShell v-else-if="Component"><component :is="Component" :key="screen" /></AppShell>
  </RouterView>
  <NoticeList />
  <ImagePicker />
  <ConfirmDialog />
</template>
