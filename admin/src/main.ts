import 'bootstrap/dist/css/bootstrap.min.css'
import 'bootstrap/js/dist/offcanvas'
import './admin.css'
import { createApp } from 'vue'
import App from './App.vue'
import { onSignedOut } from './api.ts'
import { i18n } from './i18n.ts'
import { router } from './router.ts'
import { session } from './session.ts'
import './startup.ts'

onSignedOut(() => {
  session.forget()
  const { name, fullPath } = router.currentRoute.value
  if (name !== 'login') void router.replace({ name: 'login', query: { next: fullPath, expired: '1' } })
})

createApp(App).use(i18n).use(router).mount('#app')
