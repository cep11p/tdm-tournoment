import { createApp } from 'vue'
import { createPinia } from 'pinia'

import App from './App.vue'
import router from './router'
import { setupAuthGuards } from './router/guards'
import { isPublicRoute } from './router/publicRoute'
import { useTheme } from './composables/useTheme'
import { setupHttpInterceptors } from './services/httpInterceptors'
import { useAuthStore } from './stores/auth'
import { installInsecureContextCrypto } from './auth/insecureCrypto'
import './style.css'

if (import.meta.env.DEV) {
  installInsecureContextCrypto(globalThis.crypto, {
    dev: import.meta.env.DEV,
    mode: import.meta.env.MODE,
    location: typeof window === 'undefined' ? null : window.location,
    isSecureContext: typeof window === 'undefined' ? true : window.isSecureContext,
  })
}

const pinia = createPinia()
const app = createApp(App)

app.use(pinia)
app.use(router)

const authStore = useAuthStore(pinia)

setupHttpInterceptors(pinia, {
  clearSession: () => authStore.clearSession(),
  login: () => authStore.login(),
})

setupAuthGuards(router, pinia)

const { initializeTheme } = useTheme()
initializeTheme()

const initial = router.resolve(window.location.pathname + window.location.search)

app.mount('#app')

if (!isPublicRoute(initial)) {
  void authStore.initialize(router)
}
