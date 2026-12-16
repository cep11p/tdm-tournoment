<script setup>
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  CalendarIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
  MapPinIcon,
  SignalSlashIcon,
} from '@heroicons/vue/24/outline'

import PublicTournamentService from '../services/PublicTournamentService'
import {
  activeModality,
  emptyFilterMessage,
  filterCompetitions,
  formatPublicDateRange,
  modalityFilterOptions,
  modalityLabel,
  modalityQueryValue,
  participantCountLabel,
  publicCompetitionLocation,
  publicStatusBadgeClasses,
  publicTournamentLocation,
  publicTournamentStatusClasses,
  visibleStageLabel,
} from '../utils/publicCompetitionDisplay'
import { createPublicTournamentLoader } from '../utils/publicTournamentLoad'

const UNAVAILABLE = 'Este torneo no está disponible para consulta pública.'
const NO_PUBLIC_COMPETITIONS = 'Todavía no hay competencias públicas para consultar.'

const route = useRoute()
const router = useRouter()
const tournament = ref(null)
const competitions = ref([])
const errorKind = ref('')
const isLoadingTournament = ref(false)
const isLoadingCompetitions = ref(false)

const publicId = computed(() => String(route.params.publicId ?? ''))
const requestedModality = computed(() => modalityQueryValue(route.query.modality))
const loader = createPublicTournamentLoader({
  show: (id) => PublicTournamentService.show(id),
  listCompetitions: (id) => PublicTournamentService.competitions(id),
})

const apply = (state) => {
  tournament.value = state.tournament
  competitions.value = state.competitions
  errorKind.value = state.errorKind
  isLoadingTournament.value = state.isLoadingTournament
  isLoadingCompetitions.value = state.isLoadingCompetitions
}

const load = () => loader.load(publicId.value, apply)

const filterOptions = computed(() => modalityFilterOptions(competitions.value))
const modality = computed(() => activeModality(competitions.value, requestedModality.value))
const visibleCompetitions = computed(() => filterCompetitions(competitions.value, modality.value))
const dateRange = computed(() =>
  formatPublicDateRange(tournament.value?.start_date, tournament.value?.end_date),
)
const showCompetitionError = computed(
  () => Boolean(tournament.value) && !isLoadingCompetitions.value && errorKind.value !== '',
)
const competitionErrorTitle = computed(() =>
  errorKind.value === 'rate_limit' ? 'Demasiadas consultas' : 'Sin conexión',
)
const competitionErrorMessage = computed(() => {
  if (errorKind.value === 'rate_limit') {
    return 'Esperá un momento e intentá de nuevo.'
  }

  return 'No se pudieron cargar las competencias.'
})

const statusClasses = (competition) => publicStatusBadgeClasses(competition?.status?.code)
const tournamentStatusClasses = computed(() => publicTournamentStatusClasses(tournament.value?.status?.code))

const selectModality = (value) => {
  router.replace(publicTournamentLocation(publicId.value, modalityQueryValue(value)))
}

const competitionLocation = (competition) =>
  publicCompetitionLocation(publicId.value, competition.id, modality.value)

watch(publicId, () => {
  load()
}, { immediate: true })

watch(
  () => [isLoadingCompetitions.value, errorKind.value, route.query.modality, competitions.value],
  () => {
    if (isLoadingCompetitions.value || errorKind.value !== '') {
      return
    }

    const raw = route.query.modality

    if (raw == null || raw === '') {
      return
    }

    const value = modalityQueryValue(raw)
    const offered = modalityFilterOptions(competitions.value).some((option) => option.value === value)

    if (offered && !Array.isArray(raw) && (raw === 'singles' || raw === 'doubles')) {
      return
    }

    router.replace(publicTournamentLocation(publicId.value, 'all'))
  },
)
</script>

<template>
  <section class="min-w-0 space-y-4">
    <div
      v-if="!tournament && isLoadingTournament"
      class="animate-pulse motion-reduce:animate-none rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
      role="status"
      aria-busy="true"
    >
      <p class="text-sm text-slate-600 dark:text-slate-400">Cargando torneo...</p>
      <div class="h-5 w-24 rounded-full bg-slate-200 dark:bg-slate-800" />
      <div class="mt-3 h-6 w-4/5 rounded bg-slate-200 dark:bg-slate-800" />
      <div class="mt-3 h-4 w-1/2 rounded bg-slate-200 dark:bg-slate-800" />
    </div>

    <div
      v-else-if="!tournament && errorKind === 'unavailable'"
      class="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      role="status"
    >
      <InformationCircleIcon class="h-6 w-6 text-slate-400" aria-hidden="true" />
      <h1 class="mt-2 text-lg font-semibold text-slate-900 dark:text-slate-100">Consulta no disponible</h1>
      <p class="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">{{ UNAVAILABLE }}</p>
    </div>

    <div
      v-else-if="!tournament && errorKind === 'rate_limit'"
      class="rounded-lg border border-amber-200 bg-white p-4 dark:border-amber-900 dark:bg-slate-900"
      role="alert"
    >
      <ExclamationTriangleIcon class="h-6 w-6 text-amber-600 dark:text-amber-300" aria-hidden="true" />
      <h1 class="mt-2 text-lg font-semibold text-slate-900 dark:text-slate-100">Demasiadas consultas</h1>
      <p class="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">
        Esperá un momento e intentá de nuevo.
      </p>
      <button
        type="button"
        class="mt-3 inline-flex min-h-11 items-center rounded-md bg-slate-900 px-3 text-sm font-medium text-white hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-2 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300 dark:focus-visible:ring-sky-300"
        @click="load"
      >
        Reintentar
      </button>
    </div>

    <div
      v-else-if="!tournament && errorKind"
      class="rounded-lg border border-red-200 bg-white p-4 dark:border-red-900 dark:bg-slate-900"
      role="alert"
    >
      <SignalSlashIcon class="h-6 w-6 text-red-600 dark:text-red-300" aria-hidden="true" />
      <h1 class="mt-2 text-lg font-semibold text-slate-900 dark:text-slate-100">Sin conexión</h1>
      <p class="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">
        No se pudo consultar el torneo.
      </p>
      <button
        type="button"
        class="mt-3 inline-flex min-h-11 items-center rounded-md bg-slate-900 px-3 text-sm font-medium text-white hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-2 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300 dark:focus-visible:ring-sky-300"
        @click="load"
      >
        Reintentar
      </button>
    </div>

    <template v-else-if="tournament">
      <header class="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
        <p
          class="inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold"
          :class="tournamentStatusClasses"
        >
          {{ tournament.status?.label || '—' }}
        </p>
        <h1 class="mt-2 break-words text-xl font-bold leading-tight text-slate-900 dark:text-slate-100">
          {{ tournament.name }}
        </h1>
        <div
          v-if="tournament.location || dateRange"
          class="mt-2 space-y-1 text-sm text-slate-600 dark:text-slate-400"
        >
          <p v-if="tournament.location" class="flex min-w-0 items-start gap-1.5">
            <MapPinIcon class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span class="min-w-0 break-words">{{ tournament.location }}</span>
          </p>
          <p v-if="dateRange" class="flex min-w-0 items-start gap-1.5">
            <CalendarIcon class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span class="min-w-0 break-words">{{ dateRange }}</span>
          </p>
        </div>
      </header>

      <section aria-labelledby="public-competitions-heading" class="min-w-0 space-y-3">
        <h2
          id="public-competitions-heading"
          class="text-base font-semibold text-slate-900 dark:text-slate-100"
        >
          Competencias
        </h2>

        <div
          v-if="filterOptions.length > 0"
          class="inline-flex max-w-full flex-wrap rounded-lg bg-slate-200/80 p-1 dark:bg-slate-800"
          role="group"
          aria-label="Filtrar por modalidad"
        >
          <button
            v-for="option in filterOptions"
            :key="option.value"
            type="button"
            class="inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-100 dark:focus-visible:ring-sky-300 dark:focus-visible:ring-offset-slate-950"
            :class="modality === option.value
              ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-slate-100'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'"
            :aria-pressed="modality === option.value"
            @click="selectModality(option.value)"
          >
            {{ option.label }}
          </button>
        </div>

        <div
          v-if="isLoadingCompetitions"
          role="status"
          aria-busy="true"
        >
          <p class="text-sm text-slate-600 dark:text-slate-400">Cargando competencias...</p>
          <div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div
            v-for="slot in 2"
            :key="slot"
            class="animate-pulse motion-reduce:animate-none rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
          >
            <div class="h-5 w-2/3 rounded bg-slate-200 dark:bg-slate-800" />
            <div class="mt-3 h-4 w-16 rounded bg-slate-200 dark:bg-slate-800" />
            <div class="mt-4 h-5 w-24 rounded-full bg-slate-200 dark:bg-slate-800" />
          </div>
          </div>
        </div>

        <div
          v-else-if="showCompetitionError"
          class="rounded-lg border bg-white p-4 dark:bg-slate-900"
          :class="errorKind === 'rate_limit'
            ? 'border-amber-200 dark:border-amber-900'
            : 'border-red-200 dark:border-red-900'"
          role="alert"
        >
          <ExclamationTriangleIcon
            v-if="errorKind === 'rate_limit'"
            class="h-6 w-6 text-amber-600 dark:text-amber-300"
            aria-hidden="true"
          />
          <SignalSlashIcon v-else class="h-6 w-6 text-red-600 dark:text-red-300" aria-hidden="true" />
          <h3 class="mt-2 text-base font-semibold text-slate-900 dark:text-slate-100">{{ competitionErrorTitle }}</h3>
          <p class="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">{{ competitionErrorMessage }}</p>
          <button
            type="button"
            class="mt-3 inline-flex min-h-11 items-center rounded-md bg-slate-900 px-3 text-sm font-medium text-white hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-2 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300 dark:focus-visible:ring-sky-300"
            @click="load"
          >
            Reintentar
          </button>
        </div>

        <div
          v-else-if="competitions.length === 0"
          class="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <InformationCircleIcon class="h-6 w-6 text-slate-400" aria-hidden="true" />
          <h3 class="mt-2 text-base font-semibold text-slate-900 dark:text-slate-100">Sin competencias públicas</h3>
          <p class="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">{{ NO_PUBLIC_COMPETITIONS }}</p>
        </div>

        <p
          v-else-if="visibleCompetitions.length === 0"
          class="rounded-lg border border-slate-200 bg-white p-4 text-sm leading-5 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400"
        >
          {{ emptyFilterMessage(modality) }}
        </p>

        <ul v-else class="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
          <li v-for="competition in visibleCompetitions" :key="competition.id" class="min-w-0">
            <article class="h-full min-w-0 rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <RouterLink
                :to="competitionLocation(competition)"
                class="block h-full min-w-0 rounded-lg p-3.5 text-inherit no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-inset dark:focus-visible:ring-sky-300"
              >
              <h3 class="break-words text-base font-semibold leading-snug text-slate-900 dark:text-slate-100">
                {{ competition.name }}
              </h3>
              <p class="mt-0.5 text-xs font-medium uppercase tracking-wide text-sky-700 dark:text-sky-300">
                {{ modalityLabel(competition.type) }}
              </p>
              <div class="mt-3 flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
                <div class="min-w-0">
                  <span
                    class="inline-flex max-w-full break-words rounded-full px-2.5 py-0.5 text-sm font-semibold leading-5"
                    :class="statusClasses(competition)"
                  >
                    {{ competition.status?.label || '—' }}
                  </span>
                  <p
                    v-if="visibleStageLabel(competition)"
                    class="mt-1 break-words text-xs leading-4 text-slate-500 dark:text-slate-400"
                  >
                    {{ visibleStageLabel(competition) }}
                  </p>
                </div>
                <p class="text-sm font-medium text-slate-700 dark:text-slate-200">
                  {{ participantCountLabel(competition) }}
                </p>
              </div>
              </RouterLink>
            </article>
          </li>
        </ul>
      </section>
    </template>
  </section>
</template>
