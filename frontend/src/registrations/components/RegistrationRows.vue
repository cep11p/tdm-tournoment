<script setup>
import { TrashIcon } from '@heroicons/vue/24/outline'
import { computed } from 'vue'

import AppTooltip from '../../components/AppTooltip.vue'
import { memberDisplayName } from '../../competitions/utils/checkInPresentation'
import { structureLockReason } from '../../competitions/utils/competitionStructure'
import { usePermissions } from '../../composables/usePermissions'
import { getParticipantKind } from '../../shared/constants/competitionType'
import { assignedRegistrationIds, canDeleteRegistration } from '../utils/registrationDeletion'

const props = defineProps({
  registrations: { type: Array, required: true },
  competition: Object,
  groups: Array,
})
defineEmits(['select'])
const { can } = usePermissions()
const kind = computed(() => getParticipantKind(props.competition))
const assigned = computed(() => assignedRegistrationIds(props.groups))
const canDelete = computed(() => canDeleteRegistration(props.competition, can('registrations.manage')))
</script>

<template>
  <p
    v-if="can('registrations.manage') && structureLockReason(competition) && competition.is_registrations_editable"
    class="text-sm text-amber-800 dark:text-amber-200"
  >
    No se pueden eliminar inscripciones. {{ structureLockReason(competition) }}
  </p>
  <ul class="space-y-2">
    <li
      v-for="registration in registrations"
      :key="registration.id"
    >
      <article
        class="flex items-center justify-between gap-3 rounded-md border border-slate-200 p-3 text-sm dark:border-slate-700 dark:bg-slate-950/30"
      >
        <div class="min-w-0 break-words">
          <p class="font-medium text-slate-900 dark:text-slate-100">
            {{ kind === 'player' ? memberDisplayName(registration.player) : registration.display_name }}
          </p>
          <p v-if="kind === 'player'" class="text-slate-600 dark:text-slate-400">
            Apodo: {{ registration.player?.nickname || '-' }}
          </p>
          <p v-else-if="kind === 'team'" class="mt-1 text-xs text-slate-600 dark:text-slate-400">
            {{ registration.members?.length ?? 0 }} integrantes · {{ registration.members?.map(memberDisplayName).join(', ') }}
          </p>
          <p v-if="canDelete && assigned.has(Number(registration.id))" class="mt-1 text-xs text-amber-800 dark:text-amber-200">
            Para eliminar la inscripción, primero quitá al participante del grupo.
          </p>
        </div>
        <AppTooltip v-if="canDelete && !assigned.has(Number(registration.id))" label="Eliminar inscripción">
          <button
            type="button"
            class="inline-flex rounded-md border border-red-300 bg-red-50 p-1.5 text-red-700 hover:bg-red-100 dark:border-red-800 dark:bg-red-950/30 dark:text-red-300 dark:hover:bg-red-950/50"
            aria-label="Eliminar inscripción"
            @click="$emit('select', registration)"
          >
            <TrashIcon class="h-4 w-4" aria-hidden="true" />
          </button>
        </AppTooltip>
      </article>
    </li>
  </ul>
</template>
