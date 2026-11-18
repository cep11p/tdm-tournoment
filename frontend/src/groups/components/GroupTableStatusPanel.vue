<script setup>
import {
  ArrowPathIcon,
  ArrowsRightLeftIcon,
  ExclamationTriangleIcon,
  TableCellsIcon,
} from '@heroicons/vue/24/outline'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'

import { useTransientMessage } from '../../composables/useTransientMessage'
import { extractApiErrorMessage } from '../../shared/utils/extractApiErrorMessage'
import { createAllocationPoller, documentVisibility } from '../../tournaments/utils/allocationPoller'
import {
  GROUP_STATUS_POLL_INTERVAL_MS,
  formatClockTime,
  formatTimeOfDay,
  formatWaitingSince,
} from '../../tournaments/utils/tableAllocation'
import GroupService from '../services/GroupService'
import {
  buildGroupTableStatusView,
  groupTableToneClasses,
  isStatusForGroup,
} from '../utils/groupPlayingTable'
import GroupCheckInExceptionModal from './GroupCheckInExceptionModal.vue'
import GroupPlayingTableModal from './GroupPlayingTableModal.vue'

/**
 * Estado del grupo en la asignación automática de mesas (singles y dobles).
 * Solo se monta con groups.manage: la lectura es protegida. Se actualiza
 * cada 30 segundos (ver createAllocationPoller).
 */
const props = defineProps({
  groupId: {
    type: [String, Number],
    required: true,
  },
  groupName: {
    type: String,
    default: 'Grupo',
  },
  tournamentId: {
    type: [String, Number],
    default: null,
  },
  // Solo con el estado del torneo conocido y abierto (no mientras se carga).
  actionsEnabled: {
    type: Boolean,
    default: false,
  },
  // Verdadero mientras la vista tiene un modal abierto: no se actualiza solo.
  pauseUpdates: {
    type: Boolean,
    default: false,
  },
})

const status = ref(null)
const isLoading = ref(false)
const loadError = ref('')
const lastUpdatedAt = ref(null)
const notice = useTransientMessage()
const showMoveModal = ref(false)
const exceptionMode = ref(null)

const view = computed(() => buildGroupTableStatusView(status.value))
// El tiempo de espera se calcula respecto de la última lectura.
const referenceTime = computed(() => (lastUpdatedAt.value ? Date.parse(lastUpdatedAt.value) : Date.now()))
const hasOpenModal = computed(() => showMoveModal.value || Boolean(exceptionMode.value))

const applyStatus = (payload) => {
  // Defensa adicional: una respuesta de otro grupo nunca se muestra.
  if (!isStatusForGroup(payload, props.groupId)) {
    return
  }

  status.value = payload
  loadError.value = ''
  lastUpdatedAt.value = new Date().toISOString()
}

const poller = createAllocationPoller({
  fetch: () => GroupService.getTableStatus(props.groupId),
  onData: applyStatus,
  onError: (error) => {
    loadError.value = extractApiErrorMessage(error, 'No se pudo actualizar el estado de mesa del grupo.')
  },
  onLoadingChange: (loading) => {
    isLoading.value = loading
  },
  intervalMs: GROUP_STATUS_POLL_INTERVAL_MS,
  shouldSkip: () => hasOpenModal.value || props.pauseUpdates,
  visibility: documentVisibility(),
})

const refresh = () => poller.refreshNow()

const handleSaved = ({ status: payload, message } = {}) => {
  showMoveModal.value = false
  exceptionMode.value = null

  if (payload) {
    // Más nueva que cualquier lectura en curso: la descarta.
    poller.accept(payload)
  } else {
    poller.refreshNow()
  }

  notice.show(message || 'Estado de mesa actualizado.')
}

// Cambio de grupo (misma vista, otra ruta): se descarta lo pendiente del
// grupo anterior y se empieza de cero.
watch(
  () => props.groupId,
  () => {
    poller.stop()
    status.value = null
    loadError.value = ''
    lastUpdatedAt.value = null
    showMoveModal.value = false
    exceptionMode.value = null
    poller.start()
  },
)

onMounted(() => {
  poller.start()
})

onBeforeUnmount(() => {
  poller.stop()
})

defineExpose({ refresh })
</script>

<template>
  <section
    class="space-y-3 rounded-md border border-slate-200 bg-white p-4 text-sm dark:border-slate-700 dark:bg-slate-900"
    aria-labelledby="group-table-status-title"
    data-testid="group-table-status"
  >
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div class="flex items-center gap-2">
        <TableCellsIcon class="h-5 w-5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
        <h2 id="group-table-status-title" class="font-medium text-slate-900 dark:text-slate-100">Mesa del grupo</h2>
        <span
          v-if="view"
          class="inline-flex rounded-full px-2 py-0.5 text-xs font-medium"
          :class="groupTableToneClasses(view.tone)"
        >
          {{ view.stateLabel }}
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <RouterLink
          v-if="tournamentId"
          :to="`/tournaments/${tournamentId}/table-allocation`"
          class="text-sm font-medium text-emerald-700 hover:underline dark:text-emerald-300"
        >
          Ver todas las mesas
        </RouterLink>
        <span v-if="lastUpdatedAt" class="text-xs text-slate-500 dark:text-slate-400">
          Actualizado a las {{ formatClockTime(lastUpdatedAt) }}
        </span>
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
          :disabled="isLoading"
          aria-label="Actualizar estado de mesa"
          @click="refresh"
        >
          <ArrowPathIcon class="h-4 w-4" :class="{ 'animate-spin': isLoading }" aria-hidden="true" />
          Actualizar
        </button>
      </div>
    </div>

    <p v-if="isLoading && !view" class="text-slate-600 dark:text-slate-300" role="status">Cargando estado de mesa...</p>
    <p
      v-if="loadError"
      :class="view ? 'text-amber-800 dark:text-amber-200' : 'text-red-600 dark:text-red-400'"
      role="alert"
    >
      {{ loadError }}
      <template v-if="view && lastUpdatedAt">Se muestran los datos de las {{ formatClockTime(lastUpdatedAt) }}.</template>
    </p>
    <p v-if="notice.message" class="text-emerald-700 dark:text-emerald-300" role="status">{{ notice.message }}</p>

    <template v-if="view">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="space-y-0.5 text-slate-700 dark:text-slate-200">
          <p v-if="view.tableName" class="text-base">
            Juega en <span class="font-semibold text-slate-900 dark:text-slate-100" data-testid="group-table-status-table">{{ view.tableName }}</span>
            <span v-if="view.assignedAt" class="text-xs text-slate-500 dark:text-slate-400">
              · desde las {{ formatTimeOfDay(view.assignedAt) }}
            </span>
          </p>
          <p v-else-if="view.queueLabel" class="text-base">
            <span class="font-semibold text-slate-900 dark:text-slate-100">{{ view.queueLabel }}</span>
            <span v-if="view.queuedAt" class="text-xs text-slate-500 dark:text-slate-400">
              · {{ formatWaitingSince(view.queuedAt, referenceTime) }}
            </span>
          </p>
          <p v-else-if="view.state === 'finished'">El grupo ya jugó todos sus partidos.</p>
          <p v-else>Sin mesa asignada. La asignación es automática.</p>
        </div>

        <div v-if="actionsEnabled" class="flex flex-wrap gap-2">
          <button
            v-if="view.canMove"
            type="button"
            class="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
            @click="showMoveModal = true"
          >
            <ArrowsRightLeftIcon class="h-4 w-4" aria-hidden="true" />
            Trasladar a otra mesa
          </button>
          <button
            v-if="view.canGrantException"
            type="button"
            class="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200 dark:hover:bg-emerald-950/60"
            @click="exceptionMode = 'grant'"
          >
            Habilitar sin acreditación completa
          </button>
          <button
            v-if="view.canRevokeException"
            type="button"
            class="rounded-md border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/40"
            @click="exceptionMode = 'revoke'"
          >
            Revocar habilitación
          </button>
        </div>
      </div>

      <p
        v-if="view.pausedNotice"
        class="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100"
      >
        {{ view.pausedNotice }}
      </p>

      <p
        v-if="view.exception"
        class="rounded-md border border-violet-200 bg-violet-50 px-3 py-2 text-violet-900 dark:border-violet-900 dark:bg-violet-950/30 dark:text-violet-100"
      >
        Habilitado excepcionalmente
        <span v-if="view.exception.grantedBy">por {{ view.exception.grantedBy }}</span>
        <span v-if="view.exception.grantedAt">a las {{ formatTimeOfDay(view.exception.grantedAt) }}</span>.
        Solo se cargan resultados de partidos con todos sus jugadores acreditados.
      </p>

      <div v-if="view.busyPlayers.length > 0" class="space-y-1">
        <p class="font-medium text-slate-900 dark:text-slate-100">Esperando a jugadores que están en otra mesa:</p>
        <ul class="space-y-0.5 text-slate-700 dark:text-slate-300">
          <li v-for="busy in view.busyPlayers" :key="busy.playerId">
            <span class="font-medium">{{ busy.name }}</span> · {{ busy.location }}
          </li>
        </ul>
      </div>

      <div v-if="view.reasons.length > 0" class="space-y-1">
        <p class="font-medium text-slate-900 dark:text-slate-100">Por qué todavía no recibe mesa:</p>
        <ul class="list-inside list-disc text-slate-700 dark:text-slate-300">
          <li v-for="reason in view.reasons" :key="reason">{{ reason }}</li>
        </ul>
        <p v-if="view.missingCheckIns.length > 0" class="text-slate-600 dark:text-slate-400">
          Falta acreditar: {{ view.missingCheckIns.join(', ') }}.
        </p>
      </div>

      <ul v-if="view.warnings.length > 0" class="space-y-1">
        <li
          v-for="warning in view.warnings"
          :key="warning"
          class="flex gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100"
        >
          <ExclamationTriangleIcon class="h-4 w-4 shrink-0" aria-hidden="true" />
          {{ warning }}
        </li>
      </ul>
    </template>

    <GroupPlayingTableModal
      :show="showMoveModal"
      :tournament-id="tournamentId"
      :group-id="groupId"
      :group-name="groupName"
      :current-table-id="view?.tableId ?? null"
      :current-table-name="view?.tableName ?? ''"
      @close="showMoveModal = false"
      @saved="handleSaved"
    />

    <GroupCheckInExceptionModal
      :mode="exceptionMode"
      :group-id="groupId"
      :group-name="groupName"
      :missing-check-ins="view?.missingCheckIns ?? []"
      @close="exceptionMode = null"
      @saved="handleSaved"
    />
  </section>
</template>
