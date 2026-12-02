import { storeToRefs } from 'pinia'

import { useAuthStore } from '../stores/auth'

export function useCapabilities() {
  const authStore = useAuthStore()
  const { tableAllocationCapability, tableAllocationEnabled } = storeToRefs(authStore)

  return {
    tableAllocationCapability,
    tableAllocationEnabled,
  }
}
