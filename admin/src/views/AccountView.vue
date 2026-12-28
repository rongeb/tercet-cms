<script setup lang="ts">
import { reactive } from 'vue'
import { useI18n } from 'vue-i18n'
import LanguageSelect from '../components/LanguageSelect.vue'
import PageHeader from '../components/PageHeader.vue'
import { useMessage } from '../composables/useMessage.ts'
import { useNotify } from '../composables/useNotify.ts'
import { useSubmit } from '../composables/useSubmit.ts'
import { session } from '../session.ts'

const { t } = useI18n()
const notify = useNotify()
const { report } = useMessage()
const { busy, submit, errorOf } = useSubmit()
const form = reactive({ current: '', password: '', confirm: '' })
const FIELDS = [['current', 'current-password'], ['password', 'new-password'], ['confirm', 'new-password']] as const

async function change() {
  if (!(await submit(() => session.changePassword({ ...form })))) return
  Object.assign(form, { current: '', password: '', confirm: '' })
  notify.success(t('account.changed'))
}
</script>

<template>
  <PageHeader :title="t('account.title')" />
  <p v-if="session.user.value?.mustChangePassword" class="alert alert-warning admin-text">{{ t('account.mustChange') }}</p>
  <div class="admin-narrow">
    <h2 class="h5">{{ t('account.passwordTitle') }}</h2>
    <p v-if="!session.user.value?.hasPassword" class="mb-5">{{ t('identity.noPassword') }}</p>
    <form v-else class="mb-5" @submit.prevent="change">
      <input type="text" class="d-none" autocomplete="username" :value="session.user.value?.username" readonly tabindex="-1" aria-hidden="true">
      <div v-for="[name, complete] in FIELDS" :key="name" class="mb-3">
        <label class="form-label" :for="name">{{ t(`account.${name}`) }}</label>
        <input :id="name" v-model="form[name]" class="form-control" :class="{ 'is-invalid': errorOf(name) }" type="password" :autocomplete="complete" required :aria-describedby="`${name}-help`">
        <div :id="`${name}-help`"><div v-if="errorOf(name)" class="invalid-feedback d-block">{{ errorOf(name) }}</div><div v-if="name === 'password'" class="form-text">{{ t('account.rule') }}</div></div>
      </div>
      <button class="btn btn-primary" :disabled="busy">{{ t('account.submit') }}</button>
    </form>
    <h2 class="h5"><label for="language">{{ t('account.languageTitle') }}</label></h2>
    <LanguageSelect id="language" @changed="notify.success(t('account.languageChanged'))" @failed="report" />
    <div class="form-text">{{ t('account.languageHelp') }}</div>
  </div>
</template>
