import { tableAllocationRouteAccess } from '../auth/capabilities'
import { useAuthStore } from '../stores/auth'

/**
 * @param {import('vue-router').Router} router
 * @param {import('pinia').Pinia} pinia
 */
export function setupAuthGuards(router, pinia) {
  const authStore = useAuthStore(pinia)

  router.beforeEach(async (to) => {
    if (to.name === 'forbidden') {
      return true
    }

    if (!authStore.isReady || authStore.isLoadingProfile) {
      await waitForAuthSettled(authStore)
    }

    const requiresAuth = to.meta.requiresAuth !== false

    if (requiresAuth && !authStore.isAuthenticated) {
      if (!authStore.isLoggingIn) {
        authStore.isLoggingIn = true
        await authStore.login()
      }

      return false
    }

    if (to.meta.requiresTableAllocation) {
      const access = tableAllocationRouteAccess({
        isLoadingProfile: authStore.isLoadingProfile,
        hasProfile: authStore.hasProfile,
        hasPermission: authStore.hasPermission(to.meta.permission),
        hasProfileError: Boolean(authStore.error),
        capability: authStore.tableAllocationCapability,
      })

      if (access === 'forbidden') {
        return {
          name: 'forbidden',
          query: {
            from: to.fullPath,
          },
        }
      }

      if (access === 'redirect-tournament') {
        return {
          name: 'tournaments-detail',
          params: { id: to.params.id },
        }
      }

      if (access !== 'allow') {
        return true
      }
    }

    const requiredPermission = to.meta.permission

    if (
      requiredPermission &&
      !to.meta.requiresTableAllocation &&
      !authStore.hasPermission(requiredPermission)
    ) {
      return {
        name: 'forbidden',
        query: {
          from: to.fullPath,
        },
      }
    }

    return true
  })
}

function waitForAuthSettled(authStore) {
  const settled = () => authStore.isReady && !authStore.isLoadingProfile

  if (settled()) {
    return Promise.resolve()
  }

  return new Promise((resolve) => {
    const intervalId = window.setInterval(() => {
      if (settled()) {
        window.clearInterval(intervalId)
        resolve()
      }
    }, 50)
  })
}
