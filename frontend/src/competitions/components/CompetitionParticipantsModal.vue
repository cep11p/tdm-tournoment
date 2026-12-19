<script setup>
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'

import DeleteRegistrationModal from '../../registrations/components/DeleteRegistrationModal.vue'
import RegistrationRows from '../../registrations/components/RegistrationRows.vue'
import { participantPlural } from '../../shared/constants/competitionType'
import BaseModal from '../../shared/components/BaseModal.vue'
import CompetitionContextHint from './CompetitionContextHint.vue'

const props = defineProps({
  show: {
    type: Boolean,
    default: false,
  },
  groups: Array,
  registrations: {
    type: Array,
    default: () => [],
  },
  competition: {
    type: Object,
    default: null,
  },
  registrationsEditable: {
    type: Boolean,
    default: false,
  },
  registrationsRoute: {
    type: String,
    required: true,
  },
  registrationsLockMessage: {
    type: String,
    default: null,
  },
})

const emit = defineEmits(['close', 'removed'])
const selected = ref(null)
const notice = ref('')

const handleRemoved = (id, message) => {
  selected.value = null
  notice.value = message || 'Inscripción eliminada.'
  emit('removed', id)
}

const participantCount = computed(() => props.registrations.length)

const modalTitle = computed(() => {
  const label = participantPlural(props.competition)

  return `${label.charAt(0).toUpperCase()}${label.slice(1)} inscriptos`
})

const modalDescription = computed(() => {
  const count = participantCount.value
  const label = participantPlural(props.competition)

  if (count === 0) {
    return `Todavía no hay ${label} inscriptos.`
  }

  return `${count} ${label} inscripto${count === 1 ? '' : 's'}.`
})

const emptyStateMessage = computed(() => {
  const label = participantPlural(props.competition)

  return `Esta competencia todavía no tiene ${label} inscriptos.`
})
</script>

<template>
  <BaseModal
    :show="show && !selected"
    :title="modalTitle"
    :description="modalDescription"
    size="lg"
    @close="notice = ''; emit('close')"
  >
    <p v-if="notice" role="status" class="mb-3 text-slate-700 dark:text-slate-200">{{ notice }}</p>
    <CompetitionContextHint
      v-if="!registrationsEditable && registrationsLockMessage"
      :message="registrationsLockMessage"
      variant="warning"
      use-lock-icon
      class="mb-3"
    />

    <div
      v-if="registrations.length === 0"
      class="rounded-md border border-slate-200 p-4 text-slate-600 dark:border-slate-700 dark:text-slate-300"
    >
      {{ emptyStateMessage }}
    </div>

    <RegistrationRows
      v-else
      :registrations="registrations"
      :competition="competition"
      :groups="groups"
      @select="selected = $event"
    />

    <template #footer>
      <RouterLink
        v-if="registrationsEditable"
        :to="registrationsRoute"
        class="rounded-md bg-emerald-700 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-600"
        @click="$emit('close')"
      >
        Gestionar inscripciones
      </RouterLink>
    </template>
  </BaseModal>
  <DeleteRegistrationModal
    v-if="show && selected"
    :competition="competition"
    :registration="selected"
    @close="selected = null"
    @removed="handleRemoved"
  />
</template>
