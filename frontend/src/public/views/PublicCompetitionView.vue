<script setup>
import { computed, onUnmounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  ArrowLeftIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
  SignalSlashIcon,
} from '@heroicons/vue/24/outline'

import PublicCompetitionBracket from '../components/PublicCompetitionBracket.vue'
import PublicCompetitionGroups from '../components/PublicCompetitionGroups.vue'
import PublicCompetitionResults from '../components/PublicCompetitionResults.vue'
import PublicTournamentService from '../services/PublicTournamentService'
import {
  defaultPublicRound,
  formatSummary,
  matchFormatLines,
  modalityLabel,
  modalityQueryValue,
  participantCountLabel,
  pointsPerSetLabel,
  publicCompetitionLocation,
  publicGroupsLocation,
  publicKnockoutLocation,
  publicResultsLocation,
  publicStatusBadgeClasses,
  publicTournamentLocation,
  qualifiedPerGroupLabel,
  resolvePublicCompetitionNavigation,
  samePublicCompetitionQuery,
  sectionQueryValue,
  showsResultsSection,
  visibleCategory,
  visibleStageLabel,
} from '../utils/publicCompetitionDisplay'
import { createPublicBracketLoader } from '../utils/publicBracketLoad'
import { createPublicCompetitionLoader } from '../utils/publicCompetitionLoad'
import { createPublicGroupsLoader } from '../utils/publicGroupsLoad'
import { createPublicResultsLoader } from '../utils/publicResultsLoad'

const TOURNAMENT_UNAVAILABLE = 'Este torneo no está disponible para consulta pública.'
const COMPETITION_UNAVAILABLE = 'Esta competencia no está disponible para consulta pública.'

const route = useRoute()
const router = useRouter()
const tournament = ref(null)
const competition = ref(null)
const errorKind = ref('')
const isLoading = ref(false)
const groups = ref(null)
const groupsError = ref('')
const groupsLoading = ref(false)
const bracket = ref(null)
const bracketError = ref('')
const bracketLoading = ref(false)
const results = ref(null)
const resultsError = ref('')
const resultsLoading = ref(false)

const publicId = computed(() => String(route.params.publicId ?? ''))
const competitionId = computed(() => String(route.params.competitionId ?? ''))
const loader = createPublicCompetitionLoader({
  showTournament: (id) => PublicTournamentService.show(id),
  showCompetition: (id, competitionKey) => PublicTournamentService.competition(id, competitionKey),
})
const groupsLoader = createPublicGroupsLoader({
  listGroups: (id, competitionKey) => PublicTournamentService.groups(id, competitionKey),
})
const bracketLoader = createPublicBracketLoader({
  showBracket: (id, competitionKey) => PublicTournamentService.bracket(id, competitionKey),
})
const resultsLoader = createPublicResultsLoader({
  showResults: (id, competitionKey) => PublicTournamentService.results(id, competitionKey),
})

const apply = (state) => {
  tournament.value = state.tournament
  competition.value = state.competition
  errorKind.value = state.errorKind
  isLoading.value = state.isLoading
}

const resetGroups = () => {
  groupsLoader.invalidate()
  groups.value = null
  groupsError.value = ''
  groupsLoading.value = false
}

const resetBracket = () => {
  bracketLoader.invalidate()
  bracket.value = null
  bracketError.value = ''
  bracketLoading.value = false
}

const resetResults = () => {
  resultsLoader.invalidate()
  results.value = null
  resultsError.value = ''
  resultsLoading.value = false
}

const applyGroups = (state) => {
  if (state.errorKind === 'unavailable') {
    resetGroups()
    competition.value = null
    errorKind.value = 'unavailable_competition'

    return
  }

  groups.value = state.groups
  groupsError.value = state.errorKind
  groupsLoading.value = state.isLoading
}

const load = () => loader.load(publicId.value, competitionId.value, apply)

const loadGroups = ({ force = false } = {}) => groupsLoader.load(
  publicId.value,
  competitionId.value,
  applyGroups,
  { force },
)

const applyBracket = (state) => {
  if (state.errorKind === 'unavailable') {
    resetBracket()
    competition.value = null
    errorKind.value = 'unavailable_competition'

    return
  }

  bracket.value = state.bracket
  bracketError.value = state.errorKind
  bracketLoading.value = state.isLoading
}

const loadBracket = ({ force = false } = {}) => bracketLoader.load(
  publicId.value,
  competitionId.value,
  applyBracket,
  { force },
)

const applyResults = (state) => {
  if (state.errorKind === 'unavailable') {
    resetResults()
    competition.value = null
    errorKind.value = 'unavailable_competition'

    return
  }

  results.value = state.results
  resultsError.value = state.errorKind
  resultsLoading.value = state.isLoading
}

const loadResults = ({ force = false } = {}) => resultsLoader.load(
  publicId.value,
  competitionId.value,
  applyResults,
  { force },
)

const openSummary = () => {
  if (section.value === '') {
    return
  }

  router.push(publicCompetitionLocation(
    publicId.value,
    competitionId.value,
    modalityQueryValue(route.query.modality),
  ))
}

const openGroups = () => {
  if (section.value === 'groups') {
    return
  }

  const first = Array.isArray(groups.value) && groups.value.length > 0 ? groups.value[0].id : ''

  router.push(publicGroupsLocation(
    publicId.value,
    competitionId.value,
    modalityQueryValue(route.query.modality),
    first,
  ))
}

const selectGroup = (groupId) => {
  if (String(groupId) === selectedGroupId.value) {
    return
  }

  router.replace(publicGroupsLocation(
    publicId.value,
    competitionId.value,
    modalityQueryValue(route.query.modality),
    groupId,
  ))
}

const openKnockout = () => {
  if (section.value === 'knockout') {
    return
  }

  const round = bracket.value?.available ? defaultPublicRound(bracket.value.rounds) : ''

  router.push(publicKnockoutLocation(
    publicId.value,
    competitionId.value,
    modalityQueryValue(route.query.modality),
    round,
  ))
}

const selectRound = (roundNumber) => {
  if (String(roundNumber) === selectedRound.value) {
    return
  }

  router.replace(publicKnockoutLocation(
    publicId.value,
    competitionId.value,
    modalityQueryValue(route.query.modality),
    roundNumber,
    bracketView.value,
  ))
}

const selectPresentation = (view) => {
  const next = view === 'bracket' ? 'bracket' : ''

  if (next === bracketView.value) {
    return
  }

  router.replace(publicKnockoutLocation(
    publicId.value,
    competitionId.value,
    modalityQueryValue(route.query.modality),
    selectedRound.value,
    next,
  ))
}

const openResults = () => {
  if (section.value === 'results') {
    return
  }

  router.push(publicResultsLocation(
    publicId.value,
    competitionId.value,
    modalityQueryValue(route.query.modality),
  ))
}

const openMatch = (roundNumber) => {
  router.replace(publicKnockoutLocation(
    publicId.value,
    competitionId.value,
    modalityQueryValue(route.query.modality),
    roundNumber,
  ))
}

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
const hasGroupStage = computed(() => competition.value?.format?.has_group_stage === true)
const resultsAvailable = computed(() => showsResultsSection(competition.value))
const sheetReady = computed(() => Boolean(competition.value) && !errorKind.value && !isLoading.value)
const navigation = computed(() => {
  if (!sheetReady.value) {
    return null
  }

  const knockoutReady = sectionQueryValue(route.query.section) === 'knockout'
    && !bracketLoading.value
    && !bracketError.value
    && bracket.value != null

  return resolvePublicCompetitionNavigation({
    modality: route.query.modality,
    section: route.query.section,
    group: route.query.group,
    round: route.query.round,
    view: route.query.view,
    hasGroupStage: hasGroupStage.value,
    resultsAvailable: resultsAvailable.value,
    groups: hasGroupStage.value && sectionQueryValue(route.query.section) === 'groups' ? groups.value : null,
    rounds: knockoutReady ? (bracket.value.available ? bracket.value.rounds : []) : null,
  })
})
const section = computed(() => navigation.value?.section ?? '')
const selectedGroupId = computed(() => navigation.value?.group ?? '')
const selectedRound = computed(() => navigation.value?.round ?? '')
const bracketView = computed(() => navigation.value?.view ?? '')

const pageErrorTitle = computed(() => (errorKind.value === 'rate_limit' ? 'Demasiadas consultas' : 'Sin conexión'))
const pageErrorMessage = computed(() => {
  if (errorKind.value === 'rate_limit') {
    return 'Esperá un momento e intentá de nuevo.'
  }

  return 'No se pudo consultar el torneo.'
})

watch([publicId, competitionId], () => {
  resetGroups()
  resetBracket()
  resetResults()
  load()
}, { immediate: true })

watch(navigation, (resolved) => {
  if (!resolved || samePublicCompetitionQuery(route.query, resolved.query)) {
    return
  }

  router.replace({
    name: 'public-competition',
    params: {
      publicId: publicId.value,
      competitionId: competitionId.value,
    },
    query: resolved.query,
  })
})

watch(
  () => [
    publicId.value,
    competitionId.value,
    sheetReady.value && hasGroupStage.value && sectionQueryValue(route.query.section) === 'groups',
  ],
  ([, , shouldLoad]) => {
    if (!shouldLoad) {
      return
    }

    loadGroups()
  },
)

watch(
  () => [
    publicId.value,
    competitionId.value,
    sheetReady.value && sectionQueryValue(route.query.section) === 'knockout',
  ],
  ([, , shouldLoad]) => {
    if (!shouldLoad) {
      return
    }

    loadBracket()
  },
)

watch(
  () => [
    publicId.value,
    competitionId.value,
    sheetReady.value && resultsAvailable.value && sectionQueryValue(route.query.section) === 'results',
  ],
  ([, , shouldLoad]) => {
    if (!shouldLoad) {
      return
    }

    loadResults()
  },
)

onUnmounted(() => {
  groupsLoader.invalidate()
  bracketLoader.invalidate()
  resultsLoader.invalidate()
})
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

      <template v-else-if="competition">
        <div
          class="inline-flex max-w-full flex-wrap rounded-lg bg-slate-200/80 p-1 dark:bg-slate-800"
          role="tablist"
          aria-label="Secciones de la competencia"
        >
          <button
            type="button"
            role="tab"
            class="inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-100 dark:focus-visible:ring-sky-300 dark:focus-visible:ring-offset-slate-950"
            :class="section === ''
              ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-slate-100'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'"
            :aria-selected="section === ''"
            @click="openSummary"
          >
            Resumen
          </button>
          <button
            v-if="hasGroupStage"
            type="button"
            role="tab"
            class="inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-100 dark:focus-visible:ring-sky-300 dark:focus-visible:ring-offset-slate-950"
            :class="section === 'groups'
              ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-slate-100'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'"
            :aria-selected="section === 'groups'"
            @click="openGroups"
          >
            Grupos
          </button>
          <button
            type="button"
            role="tab"
            class="inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-100 dark:focus-visible:ring-sky-300 dark:focus-visible:ring-offset-slate-950"
            :class="section === 'knockout'
              ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-slate-100'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'"
            :aria-selected="section === 'knockout'"
            @click="openKnockout"
          >
            Eliminatorias
          </button>
          <button
            v-if="resultsAvailable"
            type="button"
            role="tab"
            class="inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-100 dark:focus-visible:ring-sky-300 dark:focus-visible:ring-offset-slate-950"
            :class="section === 'results'
              ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-slate-100'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'"
            :aria-selected="section === 'results'"
            @click="openResults"
          >
            Resultados
          </button>
        </div>

        <PublicCompetitionGroups
          v-if="section === 'groups'"
          :competition-type="competition.type"
          :groups="groups"
          :selected-group-id="selectedGroupId"
          :is-loading="groupsLoading"
          :error-kind="groupsError"
          @select="selectGroup"
          @retry="loadGroups({ force: true })"
        />

        <PublicCompetitionResults
          v-else-if="section === 'results'"
          :competition-type="competition.type"
          :results="results"
          :is-loading="resultsLoading"
          :error-kind="resultsError"
          @retry="loadResults({ force: true })"
        />

        <PublicCompetitionBracket
          v-else-if="section === 'knockout'"
          :bracket="bracket"
          :selected-round="selectedRound"
          :presentation="bracketView"
          :is-loading="bracketLoading"
          :error-kind="bracketError"
          @select="selectRound"
          @present="selectPresentation"
          @open="openMatch"
          @retry="loadBracket({ force: true })"
        />

      <div
        v-else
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
    </template>
  </section>
</template>
