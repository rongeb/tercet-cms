<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useMessage } from '../composables/useMessage.ts'
import { session } from '../session.ts'
import SideMenu from './SideMenu.vue'

const { t } = useI18n()
const router = useRouter()
const { report } = useMessage()

async function logout() {
  try {
    await session.logout()
    await router.push({ name: 'login' })
  } catch (error) { report(error) }
}
const skip = () => document.getElementById('main')?.focus()
</script>

<template>
  <a class="visually-hidden-focusable" href="#main" @click.prevent="skip">{{ t('app.skip') }}</a>
  <header class="navbar navbar-expand-lg bg-dark navbar-dark px-3">
    <RouterLink class="navbar-brand" to="/"><img :src="'/assets/tercet-dark.svg'" :alt="t('app.name')" width="145" height="24"></RouterLink>
    <button class="navbar-toggler" type="button" data-bs-toggle="offcanvas" data-bs-target="#menu" aria-controls="menu" :aria-label="t('app.openMenu')"><span class="navbar-toggler-icon" /></button>
    <div class="d-flex ms-auto align-items-center gap-3 user">
      <a class="link-light" href="/" target="_blank" rel="noopener">{{ t('app.viewSite') }}</a>
      <RouterLink class="link-light text-truncate" to="/account" :title="t('app.account')">{{ session.user.value?.username }}</RouterLink>
      <button type="button" class="btn btn-sm btn-outline-light text-nowrap" @click="logout">{{ t('app.logout') }}</button>
    </div>
  </header>
  <div class="shell">
    <SideMenu v-if="!session.user.value?.mustChangePassword" />
    <main id="main" class="content" tabindex="-1"><slot /></main>
  </div>
</template>

<style scoped>
.shell { display: flex; min-height: calc(100vh - 56px); }
.content { flex: 1; min-width: 0; padding: 1.5rem; max-width: 90rem; }
@media (max-width: 575px) {
  .content { padding: 1rem; }
  .user { width: 100%; justify-content: space-between; margin-top: .5rem; }
}
</style>
