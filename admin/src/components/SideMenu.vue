<script setup lang="ts">
import Offcanvas from 'bootstrap/js/dist/offcanvas'
import { computed, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { session } from '../session.ts'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const root = useTemplateRef<HTMLElement>('root')
const query = shallowRef('')

const link = (name: string, to = `/${name}`) => ({ name, to })
const groups = computed(() => [
  { name: '', links: [link('dashboard', '/')] },
  { name: 'site', links: ['pages', 'sections', 'contents', 'arrangement', 'files', 'html-templates'].map((n) => link(n)) },
  { name: 'referencing', links: [link('seo'), link('seoSettings', '/seo/settings')] },
  { name: 'exchanges', links: [link('messages'), link('comments')] },
  { name: 'extranet', links: [link('spaces'), link('members'), link('uploads')] },
  ...(session.isAdmin.value ? [{ name: 'administration', links: [link('publishing'), link('users'), link('audit')] }] : []),
])
// The most specific entry: "Site settings" wins over "SEO and GEO".
const active = computed(() => groups.value.flatMap((g) => g.links).map((l) => l.to)
  .filter((to) => route.path === to || (to !== '/' && route.path.startsWith(`${to}/`))).sort((a, b) => b.length - a.length)[0])

const close = () => Offcanvas.getInstance(root.value!)?.hide()
watch(() => route.fullPath, close)
const search = () => { if (query.value.trim()) void router.push({ name: 'search', query: { q: query.value.trim() } }) }
</script>

<template>
  <nav id="menu" ref="root" class="offcanvas-lg offcanvas-start menu" tabindex="-1" :aria-label="t('nav.label')">
    <div class="offcanvas-header d-lg-none">
      <strong>{{ t('app.menu') }}</strong>
      <button type="button" class="btn-close" data-bs-dismiss="offcanvas" data-bs-target="#menu" :aria-label="t('app.closeMenu')" />
    </div>
    <div class="offcanvas-body d-block p-3">
      <form class="mb-3" role="search" @submit.prevent="search">
        <input v-model="query" class="form-control form-control-sm" type="search" :placeholder="t('search.title')" :aria-label="t('nav.search')">
      </form>
      <template v-for="g in groups" :key="g.name">
        <div v-if="g.name" class="group">{{ t(`nav.${g.name}`) }}</div>
        <RouterLink v-for="l in g.links" :key="l.name" class="nav-link entry" :class="{ active: l.to === active }" :aria-current="l.to === active ? 'page' : undefined" :to="l.to">{{ t(`nav.${l.name}`) }}</RouterLink>
      </template>
    </div>
  </nav>
</template>

<style scoped>
.menu { width: 15rem; flex: none; background: var(--bs-tertiary-bg); border-right: 1px solid var(--bs-border-color); }
.group { margin: 1rem 0 .35rem; padding: .75rem .6rem 0; border-top: 1px solid var(--bs-border-color); font-size: 1.1rem; font-weight: 700; color: var(--bs-emphasis-color); }
.entry { padding: .3rem .6rem; border-radius: .25rem; }
.entry:hover { background: var(--bs-secondary-bg); }
.entry.active { background: var(--bs-primary); color: #fff; }
</style>
