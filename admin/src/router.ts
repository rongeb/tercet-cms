import { nextTick } from 'vue'
import { createRouter, createWebHistory, type RouteLocationNormalized } from 'vue-router'
import { i18n } from './i18n.ts'
import { session } from './session.ts'
import LoginView from './views/LoginView.vue'

declare module 'vue-router' {
  interface RouteMeta { title?: string; public?: boolean; /** Open to everyone, signed in or not. */ open?: boolean; admin?: boolean }
}

const LISTS = 'pages|sections|contents|html-templates|messages|comments|spaces|members|users'

export const router = createRouter({
  history: createWebHistory('/admin'),
  scrollBehavior: (_to, _from, saved) => saved ?? { top: 0 },
  routes: [
    { path: '/login', name: 'login', component: LoginView, meta: { title: 'login.title', public: true } },
    { path: '/invitation', name: 'invitation', component: () => import('./views/InvitationView.vue'), meta: { title: 'identity.invitationTitle', open: true } },
    { path: '/', name: 'dashboard', component: () => import('./views/DashboardView.vue'), meta: { title: 'dashboard.title' } },
    { path: '/account', name: 'account', component: () => import('./views/AccountView.vue'), meta: { title: 'account.title' } },
    { path: '/arrangement', name: 'arrangement', component: () => import('./views/ArrangementView.vue'), meta: { title: 'arrangement.title' } },
    { path: '/files', name: 'files', component: () => import('./views/FilesView.vue'), meta: { title: 'files.title' } },
    { path: '/uploads', name: 'uploads', component: () => import('./views/UploadsView.vue'), meta: { title: 'uploads.title' } },
    { path: '/search', name: 'search', component: () => import('./views/SearchView.vue'), meta: { title: 'search.title' } },
    { path: '/publishing', name: 'publishing', component: () => import('./views/PublishingView.vue'), meta: { title: 'publishing.title', admin: true } },
    { path: '/audit', name: 'audit', component: () => import('./views/AuditView.vue'), meta: { title: 'audit.title', admin: true } },
    { path: '/seo', name: 'seo', component: () => import('./views/SeoIndexView.vue'), meta: { title: 'seo.title' } },
    { path: '/seo/settings', name: 'seo-settings', component: () => import('./views/SeoSettingsView.vue'), meta: { title: 'seo.settings.title' } },
    { path: '/seo/pages/:id(\\d+)', name: 'seo-page', component: () => import('./views/SeoPageView.vue'), props: true, meta: { title: 'seo.title' } },
    { path: '/pages/:id(\\d+)/history', name: 'history', component: () => import('./views/PageHistoryView.vue'), props: true, meta: { title: 'history.title' } },
    { path: `/:resource(${LISTS})`, name: 'list', component: () => import('./views/ResourceListView.vue'), props: true },
    { path: `/:resource(${LISTS})/new`, name: 'new', component: () => import('./views/ResourceFormView.vue'), props: true },
    { path: `/:resource(${LISTS})/:id(\\d+)`, name: 'edit', component: () => import('./views/ResourceFormView.vue'), props: true },
    { path: '/:rest(.*)*', name: 'missing', component: () => import('./views/NotFoundView.vue'), meta: { title: 'notFound.title' } },
  ],
})

router.beforeEach(async (to) => {
  await session.ready()
  if (to.meta.open) return true
  const user = session.user.value
  if (to.meta.public) return user ? { name: 'dashboard' } : true
  if (!user) return { name: 'login', query: to.fullPath === '/' ? {} : { next: to.fullPath } }
  if (user.mustChangePassword && to.name !== 'account') return { name: 'account' }
  if ((to.meta.admin || to.params.resource === 'users') && user.role !== 'admin') return { name: 'dashboard' }
  return true
})

function titleOf(to: RouteLocationNormalized): string {
  const { t } = i18n.global
  const key = to.meta.title ?? (to.name === 'new' ? `resources.${to.params.resource}.new` : `resources.${to.params.resource}.title`)
  return `${t(key)} – ${t('app.name')}`
}
export const refreshTitle = () => { document.title = titleOf(router.currentRoute.value) }

router.afterEach((to, from) => {
  document.title = titleOf(to)
  // Without a reload, a screen reader would not know that the page has changed.
  if (from.matched.length && to.path !== from.path) void nextTick(() => document.getElementById('main')?.focus({ preventScroll: true }))
})
