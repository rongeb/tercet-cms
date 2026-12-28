<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { api } from '../api.ts'
import ProviderButtons from '../components/ProviderButtons.vue'
import { useMessage } from '../composables/useMessage.ts'
import { useProblem } from '../composables/useProblem.ts'
import { session } from '../session.ts'

const { t } = useI18n()
const route = useRoute()
const { describe } = useMessage()
const token = route.hash.slice(1)
const username = shallowRef('')
const problem = shallowRef(useProblem())
const other = computed(() => (session.user.value && session.user.value.username !== username.value ? session.user.value.username : ''))

// The token stays neither in the address bar nor in the history.
if (token) window.history.replaceState(window.history.state, '', window.location.pathname)

async function open() {
  if (!token) { problem.value ||= t('errors.identity.invitation'); return }
  try { username.value = (await api.post<{ username: string }>('/invitation', { token })).username } catch (error) { problem.value = describe(error) }
}
void open()
</script>

<template>
  <main id="main" class="invitation" tabindex="-1">
    <div class="card p-4 shadow-sm">
      <img class="mb-3" :src="'/assets/tercet-light.svg'" :alt="t('app.name')" width="193" height="32">
      <h1 class="h4 mb-3">{{ t('identity.invitationTitle') }}</h1>
      <p v-if="problem" class="alert alert-danger py-2" role="alert">{{ problem }}</p>
      <template v-if="username">
        <p>{{ t('identity.invitationText', { username }) }}</p>
        <p v-if="other" class="alert alert-warning py-2">{{ t('identity.otherAccount', { username: other }) }}</p>
        <ProviderButtons :token="token" @failed="problem = describe($event)" />
      </template>
      <p v-else-if="problem" class="mb-0">{{ t('identity.reopen') }} <RouterLink to="/login">{{ t('login.title') }}</RouterLink></p>
    </div>
  </main>
</template>

<style scoped>
.invitation { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 1rem; background: var(--bs-tertiary-bg); }
.invitation .card { width: min(26rem, 100%); }
</style>
