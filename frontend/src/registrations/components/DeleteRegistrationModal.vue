<script setup>
import { computed, onMounted, ref } from 'vue'

import CompetitionCheckInService from '../../competitions/services/CompetitionCheckInService'
import { memberDisplayName } from '../../competitions/utils/checkInPresentation'
import { usePermissions } from '../../composables/usePermissions'
import BaseModal from '../../shared/components/BaseModal.vue'
import RegistrationService from '../services/RegistrationService'
import { canDeleteRegistration, checkedInNames, deletionError } from '../utils/registrationDeletion'

const props = defineProps({
  competition: { type: Object, required: true },
  registration: { type: Object, required: true },
})
const emit = defineEmits(['close', 'removed'])
const { can } = usePermissions()
const loading = ref(true)
const saving = ref(false)
const error = ref('')
const present = ref([])
const allowed = computed(() => canDeleteRegistration(props.competition, can('registrations.manage')))
const { competition, registration } = props

onMounted(async () => {
  try {
    const data = await CompetitionCheckInService.get(competition.id)
    const names = checkedInNames(data, registration.id)
    if (!names) {
      error.value = 'No se pudo verificar la acreditación. Actualizá el listado antes de continuar.'
    } else {
      present.value = names
    }
  } catch {
    error.value = 'No se pudo consultar la acreditación. Volvé a intentarlo.'
  } finally {
    loading.value = false
  }
})

async function confirm() {
  if (loading.value || saving.value || error.value || !allowed.value) return
  saving.value = true
  try {
    await RegistrationService.remove(competition.id, registration.id)
    emit('removed', registration.id)
  } catch (cause) {
    if (cause?.response?.status === 404) {
      emit('removed', registration.id, deletionError(cause))
    } else {
      error.value = deletionError(cause)
    }
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <BaseModal show title="Eliminar inscripción" :prevent-close="saving" @close="emit('close')">
    <div class="space-y-3 break-words text-slate-700 dark:text-slate-200">
      <p>¿Querés eliminar la inscripción de <strong>{{ registration.display_name }}</strong> en <strong>{{ competition.name }}</strong>?</p>
      <p v-if="registration.members?.length > 1">
        Integrantes: {{ registration.members.map(memberDisplayName).join(', ') }}
      </p>
      <p v-if="loading" role="status">Consultando acreditación…</p>
      <p v-else-if="present.length" class="rounded-md bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-100">
        Se perderá la acreditación de {{ present.join(', ') }} en esta competencia.
      </p>
      <p>Esta acción no se puede deshacer. Se conservan los jugadores y sus inscripciones en otras competencias.</p>
      <p v-if="error" role="alert" class="text-red-700 dark:text-red-300">{{ error }}</p>
    </div>
    <template #footer>
      <button type="button" class="rounded-md border px-3 py-2 dark:text-slate-200" :disabled="saving" @click="emit('close')">
        {{ error ? 'Cerrar' : 'Cancelar' }}
      </button>
      <button
        v-if="!error && allowed"
        type="button"
        class="rounded-md bg-red-700 px-3 py-2 font-medium text-white hover:bg-red-600 disabled:opacity-50"
        :disabled="loading || saving"
        @click="confirm"
      >
        {{ saving ? 'Eliminando…' : 'Eliminar inscripción' }}
      </button>
    </template>
  </BaseModal>
</template>
