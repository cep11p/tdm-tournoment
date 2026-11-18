<script setup>
import { computed, ref, watch } from 'vue'

import BaseModal from '../../shared/components/BaseModal.vue'
import { extractApiErrorMessage } from '../../shared/utils/extractApiErrorMessage'
import GroupService from '../services/GroupService'

/**
 * Conceder o revocar la habilitación excepcional de un grupo: permite que
 * reciba mesa aunque falten participantes por acreditar.
 */
const props = defineProps({
  // grant | revoke; null cierra el modal.
  mode: {
    type: String,
    default: null,
  },
  groupId: {
    type: [String, Number],
    required: true,
  },
  groupName: {
    type: String,
    default: 'Grupo',
  },
  missingCheckIns: {
    type: Array,
    default: () => [],
  },
})

// saved: { status, message } con el estado del grupo devuelto por el backend.
const emit = defineEmits(['close', 'saved'])

const reason = ref('')
const isSubmitting = ref(false)
const submitError = ref('')

const isGrant = computed(() => props.mode === 'grant')

const handleClose = () => {
  if (!isSubmitting.value) {
    emit('close')
  }
}

const handleConfirm = async () => {
  if (isSubmitting.value || !props.mode) {
    return
  }

  isSubmitting.value = true
  submitError.value = ''
  const text = reason.value.trim() || null

  try {
    const status = isGrant.value
      ? await GroupService.grantCheckInException(props.groupId, text)
      : await GroupService.revokeCheckInException(props.groupId, text)

    emit('saved', {
      status,
      message: isGrant.value
        ? `${props.groupName} quedó habilitado excepcionalmente.`
        : `Se revocó la habilitación excepcional de ${props.groupName}.`,
    })
  } catch (error) {
    submitError.value = extractApiErrorMessage(
      error,
      isGrant.value ? 'No se pudo habilitar el grupo.' : 'No se pudo revocar la habilitación.',
    )
  } finally {
    isSubmitting.value = false
  }
}

watch(
  () => props.mode,
  () => {
    reason.value = ''
    submitError.value = ''
  },
)
</script>

<template>
  <BaseModal
    :show="Boolean(mode)"
    :title="isGrant ? 'Habilitar grupo sin acreditación completa' : 'Revocar habilitación excepcional'"
    size="md"
    :prevent-close="isSubmitting"
    @close="handleClose"
  >
    <div class="space-y-3">
      <template v-if="isGrant">
        <p class="text-slate-700 dark:text-slate-200">
          {{ groupName }} podrá entrar en la espera y recibir mesa aunque falten participantes por acreditar.
          Solo se podrán cargar resultados de partidos con todos sus jugadores acreditados.
        </p>
        <div v-if="missingCheckIns.length > 0">
          <p class="font-medium text-slate-900 dark:text-slate-100">Falta acreditar:</p>
          <ul class="mt-1 list-inside list-disc text-slate-700 dark:text-slate-300">
            <li v-for="name in missingCheckIns" :key="name">{{ name }}</li>
          </ul>
        </div>
      </template>
      <p v-else class="text-slate-700 dark:text-slate-200">
        {{ groupName }} dejará de estar habilitado excepcionalmente. Si todavía faltan participantes por acreditar,
        saldrá de la espera hasta completar la acreditación.
      </p>

      <div>
        <label for="check-in-exception-reason" class="block font-medium text-slate-700 dark:text-slate-200">
          Motivo <span class="font-normal text-slate-500 dark:text-slate-400">(opcional)</span>
        </label>
        <textarea
          id="check-in-exception-reason"
          v-model="reason"
          rows="2"
          maxlength="500"
          class="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
        />
      </div>

      <p v-if="submitError" class="text-red-600 dark:text-red-400" role="alert">{{ submitError }}</p>
    </div>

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
        class="rounded-md px-3 py-2 font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
        :class="
          isGrant
            ? 'bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500'
            : 'bg-red-700 hover:bg-red-600 dark:bg-red-600 dark:hover:bg-red-500'
        "
        :disabled="isSubmitting"
        @click="handleConfirm"
      >
        {{ isSubmitting ? 'Guardando...' : isGrant ? 'Habilitar' : 'Revocar' }}
      </button>
    </template>
  </BaseModal>
</template>
