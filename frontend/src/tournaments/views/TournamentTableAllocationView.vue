<script setup>
import {
  ArrowPathIcon,
  ArrowsRightLeftIcon,
  ExclamationTriangleIcon,
  PauseCircleIcon,
  PlayCircleIcon,
  WrenchScrewdriverIcon,
} from '@heroicons/vue/24/outline'
import { computed, onBeforeMount, onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import { shouldStartTableAllocationPolling } from '../../auth/capabilities'
import { useCapabilities } from '../../composables/useCapabilities'

import AppBackButton from '../../components/AppBackButton.vue'
import AppBreadcrumbs from '../../components/AppBreadcrumbs.vue'
import { usePermissions } from '../../composables/usePermissions'
import { useTransientMessage } from '../../composables/useTransientMessage'
import GroupPlayingTableModal from '../../groups/components/GroupPlayingTableModal.vue'
import { extractApiErrorMessage } from '../../shared/utils/extractApiErrorMessage'
import ReportTableFailureModal from '../components/ReportTableFailureModal.vue'
import TableAllocationActionModal from '../components/TableAllocationActionModal.vue'
import TableAllocationService from '../services/TableAllocationService'
import TournamentService from '../services/TournamentService'
import { createAllocationPoller, documentVisibility } from '../utils/allocationPoller'
import {
  ALLOCATION_ACTIONS,
  ALLOCATION_POLL_INTERVAL_MS,
  TABLE_CARD_BUTTON_CLASSES,
  TABLE_STATUS,
  availableAllocationActions,
  buildAllocationPermissions,
  buildAllocationSummary,
  buildNotReadyItems,
  buildQueueItems,
  buildTableCards,
  buildWarningMessages,
  formatClockTime,
  formatTimeOfDay,
  formatWaitingSince,
  groupDetailLink,
  queuePositionLabel,
} from '../utils/tableAllocation'

const route = useRoute()
const router = useRouter()
const { can } = usePermissions()
const { tableAllocationCapability } = useCapabilities()
const tournamentId = computed(() => route.params.id)
const allocationActive = computed(() =>
  shouldStartTableAllocationPolling(tableAllocationCapability.value),
)

const tournament = ref(null)
const tournamentError = ref('')
const overview = ref(null)
const isRefreshing = ref(false)
const loadError = ref('')
const lastUpdatedAt = ref(null)
const now = ref(Date.now())
const notice = useTransientMessage(5000)

// Modales: mientras alguno esté abierto, la actualización automática espera.
const actionModal = ref(null)
const failureTable = ref(null)
const moveTarget = ref(null)
const isModalOpen = computed(
  () => Boolean(actionModal.value || failureTable.value || moveTarget.value),
)

const permissions = computed(() =>
  buildAllocationPermissions(can, { tournamentStatus: tournament.value?.status ?? null }),
)

const tableCards = computed(() => buildTableCards(overview.value))
const summary = computed(() => buildAllocationSummary(overview.value))
const queueItems = computed(() => buildQueueItems(overview.value))
const notReadyItems = computed(() => buildNotReadyItems(overview.value))
const warnings = computed(() => buildWarningMessages(overview.value))
const generalActions = computed(() => availableAllocationActions(overview.value))
const isPaused = computed(() => Boolean(overview.value?.paused))

const summaryTiles = computed(() => [
  { key: 'free', label: 'Libres', value: summary.value.free, classes: 'text-emerald-700 dark:text-emerald-300' },
  { key: 'occupied', label: 'Ocupadas', value: summary.value.occupied, classes: 'text-sky-700 dark:text-sky-300' },
  { key: 'waiting', label: 'Esperando', value: summary.value.waiting, classes: 'text-slate-900 dark:text-slate-100' },
  { key: 'blocked', label: 'Bloqueados', value: summary.value.blocked, classes: 'text-amber-700 dark:text-amber-300' },
  { key: 'inactive', label: 'Fuera de servicio', value: summary.value.inactive, classes: 'text-slate-500 dark:text-slate-400' },
])

const tableCardClasses = (card) => {
  switch (card.status) {
    case TABLE_STATUS.OCCUPIED:
      return 'border-sky-300 bg-sky-50/60 dark:border-sky-800 dark:bg-sky-950/20'
    case TABLE_STATUS.FREE:
      return 'border-emerald-300 bg-emerald-50/60 dark:border-emerald-800 dark:bg-emerald-950/20'
    default:
      return 'border-dashed border-slate-300 bg-slate-50 dark:border-slate-700 dark:bg-slate-900/60'
  }
}

const tableBadgeClasses = (card) => {
  switch (card.status) {
    case TABLE_STATUS.OCCUPIED:
      return 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-200'
    case TABLE_STATUS.FREE:
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
    default:
      return 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
  }
}

const groupLink = (item) =>
  groupDetailLink({
    groupId: item.groupId ?? item.id,
    competitionId: item.competitionId,
    groupName: item.groupName ?? item.name,
  })

const applyOverview = (data) => {
  overview.value = data
  loadError.value = ''
  lastUpdatedAt.value = new Date().toISOString()
  now.value = Date.now()
}

const poller = createAllocationPoller({
  fetch: () => TableAllocationService.show(tournamentId.value),
  onData: applyOverview,
  onError: (error) => {
    loadError.value = extractApiErrorMessage(error, 'No se pudo actualizar el estado de las mesas.')
    now.value = Date.now()
  },
  onLoadingChange: (loading) => {
    isRefreshing.value = loading
  },
  intervalMs: ALLOCATION_POLL_INTERVAL_MS,
  shouldSkip: () => isModalOpen.value,
  visibility: documentVisibility(),
})

const handleManualRefresh = () => {
  poller.refreshNow()
}

// Respuestas de acciones: la vista general ya viene actualizada.
const handleOverviewSaved = ({ overview: data, message } = {}) => {
  actionModal.value = null
  failureTable.value = null

  if (data) {
    poller.accept(data)
  } else {
    poller.refreshNow()
  }

  notice.show(message)
}

// El modal de falla releyó las mesas tras un rechazo: la vista también se actualiza.
const handleFailureRefreshed = (data) => {
  if (!data) {
    return
  }

  poller.accept(data)

  // El modal sigue abierto con la mesa actualizada (por ejemplo, otro grupo).
  const freshCard = tableCards.value.find((card) => card.id === failureTable.value?.id)

  if (freshCard && failureTable.value) {
    failureTable.value = freshCard
  }
}

// El traslado responde con el estado del grupo: se relee la vista general.
const handleMoveSaved = ({ message } = {}) => {
  moveTarget.value = null
  notice.show(message)
  poller.refreshNow()
}

const openMove = (card) => {
  moveTarget.value = {
    groupId: card.group.id,
    groupName: card.group.name,
    tableId: card.id,
    tableName: card.displayName,
  }
}

const loadTournament = async () => {
  tournamentError.value = ''

  try {
    tournament.value = await TournamentService.show(tournamentId.value)
  } catch (error) {
    tournament.value = null
    tournamentError.value = extractApiErrorMessage(
      error,
      'No se pudo cargar el torneo: las acciones sobre las mesas no están disponibles.',
    )
  }
}

onBeforeMount(() => {
  if (!allocationActive.value) {
    router.replace({ name: 'tournaments-detail', params: { id: tournamentId.value } })
  }
})

onMounted(() => {
  if (!allocationActive.value) {
    return
  }

  loadTournament()
  poller.start()
})

onBeforeUnmount(() => {
  poller.stop()
})
</script>

<template>
  <section v-if="allocationActive" class="min-w-0 space-y-4">
    <AppBreadcrumbs :context="{ tournamentName: tournament?.name }" />

    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <h1 class="text-2xl font-bold text-slate-900 dark:text-slate-100">Mesas en juego</h1>
        <p class="mt-1 text-sm text-slate-600 dark:text-slate-300">
          {{ tournament?.name ?? `Torneo #${tournamentId}` }} · Singles y dobles en fase de grupos
        </p>
      </div>
      <AppBackButton class="shrink-0" :fallback-to="`/tournaments/${tournamentId}`" />
    </div>

    <!-- Estado de la asignación y controles generales -->
    <div
      class="flex flex-col gap-3 rounded-md border p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
      :class="
        isPaused
          ? 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30'
          : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900'
      "
    >
      <div class="flex min-w-0 items-start gap-2" role="status" aria-live="polite">
        <PauseCircleIcon v-if="isPaused" class="h-6 w-6 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
        <PlayCircleIcon v-else class="h-6 w-6 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
        <div class="min-w-0">
          <p class="font-semibold" :class="isPaused ? 'text-amber-900 dark:text-amber-100' : 'text-slate-900 dark:text-slate-100'">
            <template v-if="!overview">Asignación de mesas</template>
            <template v-else-if="isPaused">
              Asignación en pausa
              <span v-if="overview.paused_at" class="font-normal">desde las {{ formatTimeOfDay(overview.paused_at) }}</span>
            </template>
            <template v-else>Asignación automática activa</template>
          </p>
          <p class="text-xs text-slate-600 dark:text-slate-400">
            <template v-if="isPaused">Ningún grupo recibe mesa hasta reanudar.</template>
            <template v-else>Las mesas libres se asignan solas a los grupos en espera.</template>
            <span v-if="lastUpdatedAt"> · Actualizado a las {{ formatClockTime(lastUpdatedAt) }}</span>
          </p>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <template v-if="permissions.canManageAllocation && overview">
          <button
            v-for="action in generalActions"
            :key="action"
            type="button"
            class="rounded-md border px-3 py-1.5 font-medium"
            :class="
              action === 'recalculate'
                ? 'border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800'
                : action === 'pause'
                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100 dark:hover:bg-amber-950/60'
                  : 'border-emerald-600 bg-emerald-700 text-white hover:bg-emerald-600 dark:border-emerald-500 dark:bg-emerald-600 dark:hover:bg-emerald-500'
            "
            @click="actionModal = action"
          >
            {{ ALLOCATION_ACTIONS[action].confirmLabel }}
          </button>
        </template>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
          :disabled="isRefreshing"
          @click="handleManualRefresh"
        >
          <ArrowPathIcon class="h-4 w-4" :class="{ 'animate-spin': isRefreshing }" aria-hidden="true" />
          {{ isRefreshing ? 'Actualizando...' : 'Actualizar' }}
        </button>
      </div>
    </div>

    <p
      v-if="notice.message"
      class="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100"
      role="status"
    >
      {{ notice.message }}
    </p>

    <p v-if="tournamentError" class="text-sm text-red-600 dark:text-red-400" role="alert">
      {{ tournamentError }}
    </p>

    <p
      v-if="tournament?.status === 'finished'"
      class="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300"
    >
      El torneo está finalizado: el estado de las mesas es solo de consulta.
    </p>

    <!-- Errores de conexión -->
    <div
      v-if="loadError"
      class="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
      :class="
        overview
          ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100'
          : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200'
      "
      role="alert"
    >
      <span>
        {{ loadError }}
        <template v-if="overview && lastUpdatedAt">
          Se muestran los datos de las {{ formatClockTime(lastUpdatedAt) }}.
        </template>
      </span>
      <button type="button" class="font-medium underline" :disabled="isRefreshing" @click="handleManualRefresh">
        Reintentar
      </button>
    </div>

    <p v-if="!overview && isRefreshing" class="text-sm text-slate-600 dark:text-slate-400" role="status">
      Cargando mesas...
    </p>

    <template v-if="overview">
      <!-- Resumen -->
      <dl class="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <div
          v-for="tile in summaryTiles"
          :key="tile.key"
          class="rounded-md border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
          :data-testid="`allocation-summary-${tile.key}`"
        >
          <dt class="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">{{ tile.label }}</dt>
          <dd class="text-2xl font-bold" :class="tile.classes" data-testid="allocation-summary-value">{{ tile.value }}</dd>
        </div>
      </dl>

      <!-- Advertencias -->
      <ul v-if="warnings.length > 0" class="space-y-1.5" aria-label="Advertencias">
        <li
          v-for="warning in warnings"
          :key="warning.key"
          class="flex gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100"
        >
          <ExclamationTriangleIcon class="h-5 w-5 shrink-0" aria-hidden="true" />
          {{ warning.message }}
        </li>
      </ul>

      <!-- Mesas -->
      <section class="space-y-2" aria-labelledby="tables-title">
        <h2 id="tables-title" class="text-lg font-semibold text-slate-900 dark:text-slate-100">Mesas</h2>

        <div
          v-if="tableCards.length === 0"
          class="rounded-md border border-slate-200 bg-white p-4 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
        >
          Este torneo todavía no tiene mesas cargadas.
          <RouterLink :to="`/tournaments/${tournamentId}`" class="font-medium text-emerald-700 hover:underline dark:text-emerald-300">
            Cargalas desde el detalle del torneo.
          </RouterLink>
        </div>

        <ul v-else class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-testid="allocation-table-cards">
          <li
            v-for="card in tableCards"
            :key="card.id"
            class="flex flex-col gap-2 rounded-md border p-3 text-sm"
            :class="tableCardClasses(card)"
            data-testid="allocation-table-card"
            :data-table-status="card.status"
          >
            <div class="flex items-center justify-between gap-2">
              <p class="text-base font-semibold text-slate-900 dark:text-slate-100" data-testid="allocation-table-name">{{ card.displayName }}</p>
              <span class="rounded-full px-2 py-0.5 text-xs font-medium" :class="tableBadgeClasses(card)" data-testid="allocation-table-status">
                {{ card.statusLabel }}
              </span>
            </div>

            <div v-if="card.group" class="min-w-0 flex-1 space-y-0.5">
              <RouterLink
                :to="groupLink(card.group)"
                class="block truncate font-semibold text-sky-800 hover:underline dark:text-sky-200"
              >
                {{ card.group.name }}
              </RouterLink>
              <p class="truncate text-slate-600 dark:text-slate-300">{{ card.group.competitionName }}</p>
              <p class="text-xs text-slate-500 dark:text-slate-400">
                <span v-if="card.group.assignedAt">Desde las {{ formatTimeOfDay(card.group.assignedAt) }} · </span>
                {{ card.group.openGamesCount === 1 ? '1 partido pendiente' : `${card.group.openGamesCount} partidos pendientes` }}
              </p>
              <p
                v-if="card.group.hasException"
                class="inline-flex rounded-full bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-800 dark:bg-violet-950/50 dark:text-violet-200"
              >
                Habilitado sin acreditación completa
              </p>
            </div>
            <p v-else-if="card.status === 'free'" class="flex-1 text-slate-600 dark:text-slate-300">
              {{ isPaused ? 'Libre: se asignará al reanudar.' : 'Disponible para el próximo grupo.' }}
            </p>
            <p v-else class="flex-1 text-slate-500 dark:text-slate-400">
              No recibe grupos. Se reactiva desde el catálogo de mesas del torneo.
            </p>

            <div v-if="card.active" class="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap">
              <button
                v-if="card.group && permissions.canMoveGroups"
                type="button"
                :class="[TABLE_CARD_BUTTON_CLASSES, 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800']"
                :aria-label="`Trasladar ${card.group.name} desde ${card.displayName}`"
                @click="openMove(card)"
              >
                <ArrowsRightLeftIcon class="h-4 w-4" aria-hidden="true" />
                Trasladar
              </button>
              <button
                v-if="permissions.canManageAllocation"
                type="button"
                :class="[TABLE_CARD_BUTTON_CLASSES, 'border-red-300 bg-white text-red-700 hover:bg-red-50 dark:border-red-800 dark:bg-slate-900 dark:text-red-300 dark:hover:bg-red-950/40']"
                :aria-label="`Reportar falla de ${card.displayName}`"
                @click="failureTable = card"
              >
                <WrenchScrewdriverIcon class="h-4 w-4" aria-hidden="true" />
                Reportar falla
              </button>
            </div>
          </li>
        </ul>
      </section>

      <div class="grid gap-4 lg:grid-cols-2">
        <!-- Espera -->
        <section class="space-y-2" aria-labelledby="queue-title">
          <h2 id="queue-title" class="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Grupos esperando mesa
          </h2>
          <p class="text-xs text-slate-500 dark:text-slate-400">
            Reciben mesa por orden de llegada. Un grupo con jugadores ocupados cede su lugar sin perder el turno.
          </p>

          <p
            v-if="queueItems.length === 0"
            class="rounded-md border border-slate-200 bg-white p-3 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            No hay grupos esperando mesa.
          </p>

          <ol v-else class="space-y-2">
            <li
              v-for="item in queueItems"
              :key="item.groupId"
              class="flex gap-3 rounded-md border bg-white p-3 text-sm dark:bg-slate-900"
              :class="item.blocked ? 'border-amber-300 dark:border-amber-800' : 'border-slate-200 dark:border-slate-700'"
            >
              <span
                class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 font-bold text-slate-800 dark:bg-slate-800 dark:text-slate-100"
              >
                <span aria-hidden="true">{{ item.position }}</span>
                <span class="sr-only">{{ queuePositionLabel(item.position) }}</span>
              </span>
              <div class="min-w-0 flex-1 space-y-1">
                <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <RouterLink :to="groupLink(item)" class="font-semibold text-slate-900 hover:underline dark:text-slate-100">
                    {{ item.groupName }}
                  </RouterLink>
                  <span class="text-slate-600 dark:text-slate-300">{{ item.competitionName }}</span>
                  <span
                    class="rounded-full px-2 py-0.5 text-xs font-medium"
                    :class="
                      item.blocked
                        ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200'
                        : 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200'
                    "
                  >
                    {{ item.stateLabel }}
                  </span>
                  <span
                    v-if="item.hasException"
                    class="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-800 dark:bg-violet-950/50 dark:text-violet-200"
                  >
                    Habilitación excepcional
                  </span>
                </div>
                <p v-if="item.waitingSince" class="text-xs text-slate-500 dark:text-slate-400">
                  {{ formatWaitingSince(item.waitingSince, now) }}
                </p>
                <ul v-if="item.busyPlayers.length > 0" class="space-y-0.5 text-amber-900 dark:text-amber-200">
                  <li v-for="busy in item.busyPlayers" :key="busy.playerId">
                    <span class="font-medium">{{ busy.name }}</span> está jugando en {{ busy.location }}
                  </li>
                </ul>
              </div>
            </li>
          </ol>
        </section>

        <!-- Grupos que todavía no pueden recibir mesa -->
        <section class="space-y-2" aria-labelledby="not-ready-title">
          <h2 id="not-ready-title" class="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Todavía no pueden recibir mesa
          </h2>
          <p class="text-xs text-slate-500 dark:text-slate-400">
            Grupos con partidos pendientes que aún no cumplen las condiciones. Desde el detalle del grupo se puede habilitar uno sin acreditación completa.
          </p>

          <p
            v-if="notReadyItems.length === 0"
            class="rounded-md border border-slate-200 bg-white p-3 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            Todos los grupos con partidos pendientes están jugando o esperando mesa.
          </p>

          <ul v-else class="space-y-2">
            <li
              v-for="item in notReadyItems"
              :key="item.groupId"
              class="space-y-1 rounded-md border border-slate-200 bg-white p-3 text-sm dark:border-slate-700 dark:bg-slate-900"
            >
              <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                <RouterLink :to="groupLink(item)" class="font-semibold text-slate-900 hover:underline dark:text-slate-100">
                  {{ item.groupName }}
                </RouterLink>
                <span class="text-slate-600 dark:text-slate-300">{{ item.competitionName }}</span>
                <span
                  v-if="item.hasException"
                  class="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-800 dark:bg-violet-950/50 dark:text-violet-200"
                >
                  Habilitación excepcional
                </span>
              </div>
              <ul class="list-inside list-disc text-slate-700 dark:text-slate-300">
                <li v-for="reason in item.reasons" :key="reason">{{ reason }}</li>
              </ul>
              <p v-if="item.missingCheckIns.length > 0" class="text-xs text-slate-500 dark:text-slate-400">
                Falta acreditar: {{ item.missingCheckIns.join(', ') }}.
              </p>
            </li>
          </ul>
        </section>
      </div>
    </template>

    <TableAllocationActionModal
      :action="actionModal"
      :tournament-id="tournamentId"
      @close="actionModal = null"
      @saved="handleOverviewSaved"
    />

    <ReportTableFailureModal
      :show="Boolean(failureTable)"
      :tournament-id="tournamentId"
      :table="failureTable"
      :tables="overview?.tables ?? []"
      @close="failureTable = null"
      @refreshed="handleFailureRefreshed"
      @saved="handleOverviewSaved"
    />

    <GroupPlayingTableModal
      :show="Boolean(moveTarget)"
      :tournament-id="tournamentId"
      :group-id="moveTarget?.groupId ?? null"
      :group-name="moveTarget?.groupName ?? 'Grupo'"
      :current-table-id="moveTarget?.tableId ?? null"
      :current-table-name="moveTarget?.tableName ?? ''"
      @close="moveTarget = null"
      @saved="handleMoveSaved"
    />
  </section>
</template>
