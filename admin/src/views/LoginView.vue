<script setup lang="ts">
import { shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import LanguageSelect from '../components/LanguageSelect.vue'
import ProviderButtons from '../components/ProviderButtons.vue'
import { useMessage } from '../composables/useMessage.ts'
import { useProblem } from '../composables/useProblem.ts'
import { session } from '../session.ts'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const { describe } = useMessage()
const username = shallowRef('')
const password = shallowRef('')
const problem = shallowRef(useProblem())
const busy = shallowRef(false)

async function submit() {
  busy.value = true
  problem.value = ''
  try {
    await session.login(username.value, password.value)
    // Resolved by the router: only a back-office address can be reached.
    const next = typeof route.query.next === 'string' && /^\/(?!\/)/.test(route.query.next) ? route.query.next : '/'
    await router.push(next)
  } catch (error) {
    problem.value = describe(error)
    password.value = ''
  } finally { busy.value = false }
}
</script>

<template>
  <main id="main" class="login" tabindex="-1">
    <form class="card p-4 shadow-sm" @submit.prevent="submit">
      <img class="mb-2" :src="'/assets/tercet-light.svg'" :alt="t('app.name')" width="193" height="32">
      <p class="text-secondary small mb-4">{{ t('app.tagline') }}</p>
      <h1 class="h4 mb-3">{{ t('login.title') }}</h1>
      <p v-if="route.query.expired && !problem" class="alert alert-info py-2">{{ t('login.expired') }}</p>
      <p v-if="problem" class="alert alert-danger py-2" role="alert">{{ problem }}</p>
      <label class="form-label" for="username">{{ t('login.username') }}</label>
      <input id="username" v-model="username" class="form-control mb-3" autocomplete="username" autocapitalize="none" required autofocus>
      <label class="form-label" for="password">{{ t('login.password') }}</label>
      <input id="password" v-model="password" class="form-control mb-3" type="password" autocomplete="current-password" required>
      <button class="btn btn-primary" :disabled="busy">{{ t('login.submit') }}</button>
      <template v-if="session.providers.value.length">
        <p class="text-center text-secondary small my-3">{{ t('identity.or') }}</p>
        <ProviderButtons @failed="problem = describe($event)" />
      </template>
    </form>
    <div class="mt-3 d-flex align-items-center gap-2">
      <label for="language" class="small">{{ t('app.language') }}</label>
      <LanguageSelect id="language" class="form-select-sm w-auto" />
    </div>
  </main>
</template>

<style scoped>
.login { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 1rem; background: var(--bs-tertiary-bg); }
.login form { width: min(24rem, 100%); }
</style>
