<script setup>
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import {
  ArrowLeftIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
  SignalSlashIcon,
} from '@heroicons/vue/24/outline'

import PublicTournamentService from '../services/PublicTournamentService'
import {
  formatSummary,
  matchFormatLines,
  modalityLabel,
  modalityQueryValue,
  participantCountLabel,
  pointsPerSetLabel,
  publicStatusBadgeClasses,
  publicTournamentLocation,
  qualifiedPerGroupLabel,
  visibleCategory,
  visibleStageLabel,
} from '../utils/publicCompetitionDisplay'
import { createPublicCompetitionLoader } from '../utils/publicCompetitionLoad'

const TOURNAMENT_UNAVAILABLE = 'Este torneo no está disponible para consulta pública.'
const COMPETITION_UNAVAILABLE = 'Esta competencia no está disponible para consulta pública.'

const route = useRoute()
const tournament = ref(null)
const competition = ref(null)
const errorKind = ref('')
const isLoading = ref(false)

const publicId = computed(() => String(route.params.publicId ?? ''))
const competitionId = computed(() => String(route.params.competitionId ?? ''))
const loader = createPublicCompetitionLoader({
  showTournament: (id) => PublicTournamentService.show(id),
  showCompetition: (id, competitionKey) => PublicTournamentService.competition(id, competitionKey),
})

const apply = (state) => {
  tournament.value = state.tournament
  competition.value = state.competition
  errorKind.value = state.errorKind
  isLoading.value = state.isLoading
}

const load = () => loader.load(publicId.value, competitionId.value, apply)

const backTo = computed(() => publicTournamentLocation(publicId.value, modalityQueryValue(route.query.modality)))
const category = computed(() => visibleCategory(competition.value))
const stageLabel = computed(() => visibleStageLabel(competition.value))
const formatLabel = computed(() => formatSummary(competition.value))
const pointsLabel = computed(() => pointsPerSetLabel(competition.value))
const qualifiedLabel = computed(() => qualifiedPerGroupLabel(competition.value))
const matchLines = computed(() => matchFormatLines(competition.value))
const statusClasses = computed(() => publicStatusBadgeClasses(competition.value?.status?.code))
const showFormat = computed(() => Boolean(formatLabel.value || pointsLabel.value || qualifiedLabel.value))
const showMatches = computed(() => matchLines.value.length > 0)

const pageErrorTitle = computed(() => (errorKind.value === 'rate_limit' ? 'Demasiadas consultas' : 'Sin conexión'))
const pageErrorMessage = computed(() => {
  if (errorKind.value === 'rate_limit') {
    return 'Esperá un momento e intentá de nuevo.'
  }

  return 'No se pudo consultar el torneo.'
})

watch([publicId, competitionId], () => {
  load()
}, { immediate: true })
</script>

<template>
  <section class="min-w-0 space-y-4">
    <div
      v-if="isLoading && !tournament"
      class="animate-pulse motion-reduce:animate-none space-y-4"
      role="status"
      aria-busy="true"
    >
      <p class="text-sm text-slate-600 dark:text-slate-400">Cargando competencia...</p>
      <div class="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div class="h-4 w-28 rounded bg-slate-200 dark:bg-slate-800" />
        <div class="mt-3 h-4 w-2/3 rounded bg-slate-200 dark:bg-slate-800" />
        <div class="mt-4 h-5 w-24 rounded-full bg-slate-200 dark:bg-slate-800" />
        <div class="mt-3 h-6 w-4/5 rounded bg-slate-200 dark:bg-slate-800" />
      </div>
      <div class="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div class="h-4 w-32 rounded bg-slate-200 dark:bg-slate-800" />
        <div class="mt-3 h-4 w-1/2 rounded bg-slate-200 dark:bg-slate-800" />
      </div>
    </div>

    <div
      v-else-if="!tournament && errorKind === 'unavailable'"
      class="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      role="status"
    >
      <InformationCircleIcon class="h-6 w-6 text-slate-400" aria-hidden="true" />
      <h1 class="mt-2 text-lg font-semibold text-slate-900 dark:text-slate-100">Consulta no disponible</h1>
      <p class="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">{{ TOURNAMENT_UNAVAILABLE }}</p>
    </div>

    <div
      v-else-if="!tournament && errorKind === 'rate_limit'"
      class="rounded-lg border border-amber-200 bg-white p-4 dark:border-amber-900 dark:bg-slate-900"
      role="alert"
    >
      <ExclamationTriangleIcon class="h-6 w-6 text-amber-600 dark:text-amber-300" aria-hidden="true" />
      <h1 class="mt-2 text-lg font-semibold text-slate-900 dark:text-slate-100">{{ pageErrorTitle }}</h1>
      <p class="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">{{ pageErrorMessage }}</p>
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
      <h1 class="mt-2 text-lg font-semibold text-slate-900 dark:text-slate-100">{{ pageErrorTitle }}</h1>
      <p class="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">{{ pageErrorMessage }}</p>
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
        <RouterLink
          :to="backTo"
          class="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-sky-800 no-underline hover:text-sky-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-2 dark:text-sky-300 dark:hover:text-sky-100 dark:focus-visible:ring-sky-300"
        >
          <ArrowLeftIcon class="h-4 w-4 shrink-0" aria-hidden="true" />
          Volver al torneo
        </RouterLink>
        <p class="mt-1 break-words text-sm text-slate-600 dark:text-slate-400">{{ tournament.name }}</p>

        <template v-if="competition">
          <p
            class="mt-3 inline-flex max-w-full break-words rounded-full px-2.5 py-0.5 text-sm font-semibold leading-5"
            :class="statusClasses"
          >
            {{ competition.status?.label || '—' }}
          </p>
          <h1 class="mt-2 break-words text-xl font-bold leading-tight text-slate-900 dark:text-slate-100">
            {{ competition.name }}
          </h1>
          <p class="mt-1 break-words text-xs font-medium uppercase tracking-wide text-sky-700 dark:text-sky-300">
            {{ modalityLabel(competition.type) }}
            <template v-if="category">
              <span class="text-slate-300 dark:text-slate-600" aria-hidden="true"> · </span>
              <span class="font-medium normal-case tracking-normal text-slate-600 dark:text-slate-300">{{ category }}</span>
            </template>
          </p>
          <div class="mt-3 flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
            <p class="text-sm font-medium text-slate-700 dark:text-slate-200">
              {{ participantCountLabel(competition) }}
            </p>
            <p v-if="stageLabel" class="break-words text-xs leading-4 text-slate-500 dark:text-slate-400">
              {{ stageLabel }}
            </p>
          </div>
        </template>
      </header>

      <div
        v-if="errorKind === 'unavailable_competition'"
        class="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
        role="status"
      >
        <InformationCircleIcon class="h-6 w-6 text-slate-400" aria-hidden="true" />
        <h1 class="mt-2 text-lg font-semibold text-slate-900 dark:text-slate-100">Consulta no disponible</h1>
        <p class="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">{{ COMPETITION_UNAVAILABLE }}</p>
      </div>

      <div
        v-else-if="errorKind === 'rate_limit' || errorKind === 'network'"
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
        <h2 class="mt-2 text-base font-semibold text-slate-900 dark:text-slate-100">
          {{ errorKind === 'rate_limit' ? 'Demasiadas consultas' : 'Sin conexión' }}
        </h2>
        <p class="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">
          {{ errorKind === 'rate_limit' ? 'Esperá un momento e intentá de nuevo.' : 'No se pudo consultar la competencia.' }}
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
        v-else-if="competition"
        class="grid grid-cols-1 items-start gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
      >
        <section
          v-if="showFormat"
          aria-labelledby="public-format-heading"
          class="min-w-0 rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
          :class="showMatches ? '' : 'md:col-span-2'"
        >
          <h2 id="public-format-heading" class="text-base font-semibold text-slate-900 dark:text-slate-100">
            Formato de juego
          </h2>
          <ul class="mt-3 space-y-2 text-sm leading-5">
            <li v-if="formatLabel" class="break-words font-semibold text-slate-900 dark:text-slate-100">{{ formatLabel }}</li>
            <li v-if="pointsLabel" class="break-words text-slate-600 dark:text-slate-400">{{ pointsLabel }}</li>
            <li v-if="qualifiedLabel" class="break-words text-slate-600 dark:text-slate-400">{{ qualifiedLabel }}</li>
          </ul>
        </section>

        <section
          v-if="showMatches"
          aria-labelledby="public-matches-heading"
          class="min-w-0 rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
          :class="showFormat ? '' : 'md:col-span-2'"
        >
          <h2 id="public-matches-heading" class="text-base font-semibold text-slate-900 dark:text-slate-100">
            Reglas de juego
          </h2>
          <ul class="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            <li
              v-for="line in matchLines"
              :key="line.phase"
              class="flex items-baseline justify-between gap-3 py-2 text-sm first:pt-0 last:pb-0"
            >
              <span class="min-w-0 break-words text-slate-500 dark:text-slate-400">{{ line.phase }}</span>
              <span class="min-w-0 break-words text-right font-medium text-slate-900 dark:text-slate-100">{{ line.label }}</span>
            </li>
          </ul>
        </section>
      </div>
    </template>
  </section>
</template>
