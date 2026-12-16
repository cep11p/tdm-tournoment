<script setup>
import { computed } from 'vue'
import { RouterView, useRoute, useRouter } from 'vue-router'

import AppLayout from './layouts/AppLayout.vue'
import PublicLayout from './layouts/PublicLayout.vue'
import { isPublicRoute } from './router/publicRoute'
import { useAuthStore } from './stores/auth'
import AuthLoadingView from './views/AuthLoadingView.vue'

const authStore = useAuthStore()
const route = useRoute()
const router = useRouter()

const routeIsPublic = computed(() => isPublicRoute(route))

const showPublic = computed(() => {
  if (routeIsPublic.value) {
    return true
  }

  if (route.matched.length > 0 || typeof window === 'undefined') {
    return false
  }

  return isPublicRoute(router.resolve(window.location.pathname))
})

const canShowApp = computed(() => authStore.canShowApp)
</script>

<template>
  <PublicLayout v-if="showPublic">
    <RouterView v-if="routeIsPublic" />
  </PublicLayout>
  <AuthLoadingView v-else-if="!canShowApp" />
  <AppLayout v-else>
    <RouterView />
  </AppLayout>
</template>
