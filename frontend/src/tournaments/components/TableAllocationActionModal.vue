<script setup>
import { computed, ref, watch } from 'vue'

import BaseModal from '../../shared/components/BaseModal.vue'
import { extractApiErrorMessage } from '../../shared/utils/extractApiErrorMessage'
import TableAllocationService from '../services/TableAllocationService'
import { ALLOCATION_ACTIONS } from '../utils/tableAllocation'

/**
 * Confirmación de pausa, reanudación o recálculo de la asignación de mesas.
 */
const props = defineProps({
  // pause | resume | recalculate; null cierra el modal.
  action: {
    type: String,
    default: null,
  },
  tournamentId: {
    type: [String, Number],
    required: true,
  },
})

// saved: { overview, message } con la vista general devuelta por el backend.
const emit = defineEmits(['close', 'saved'])

const isSubmitting = ref(false)
const submitError = ref('')

const config = computed(() => ALLOCATION_ACTIONS[props.action] ?? null)

const handleClose = () => {
  if (!isSubmitting.value) {
    emit('close')
  }
}

const handleConfirm = async () => {
  if (!config.value || isSubmitting.value) {
    return
  }

  isSubmitting.value = true
  submitError.value = ''

  try {
    const overview = await TableAllocationService[config.value.method](props.tournamentId)
    emit('saved', { overview, message: config.value.successMessage })
  } catch (error) {
    submitError.value = extractApiErrorMessage(error, config.value.errorMessage)
  } finally {
    isSubmitting.value = false
  }
}

watch(
  () => props.action,
  () => {
    submitError.value = ''
  },
)
</script>

<template>
  <BaseModal
    :show="Boolean(config)"
    :title="config?.title ?? ''"
    :description="config?.description ?? ''"
    size="md"
    :prevent-close="isSubmitting"
    @close="handleClose"
  >
    <p v-if="submitError" class="text-red-600 dark:text-red-400" role="alert">{{ submitError }}</p>

    <template #footer>
      <button
        type="button"
        class="rounded-md border border-slate-300 px-3 py-2 font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-70 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
        :disabled="isSubmitting"
        @click="handleClose"
      >
        Cancelar
      </button>
      <button
        type="button"
        class="rounded-md bg-emerald-700 px-3 py-2 font-medium text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-70 dark:bg-emerald-600 dark:hover:bg-emerald-500"
        :disabled="isSubmitting"
        @click="handleConfirm"
      >
        {{ isSubmitting ? config?.pendingLabel : config?.confirmLabel }}
      </button>
    </template>
  </BaseModal>
</template>
