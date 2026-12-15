<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import AppBackButton from '../../components/AppBackButton.vue'
import AppBreadcrumbs from '../../components/AppBreadcrumbs.vue'
import { usePermissions } from '../../composables/usePermissions'
import { useTransientMessage } from '../../composables/useTransientMessage'
import CompetitionService from '../../competitions/services/CompetitionService'
import TournamentService from '../../tournaments/services/TournamentService'
import GameResultModal from '../../games/components/GameResultModal.vue'
import GameService from '../../games/services/GameService'
import TeamTieService from '../services/TeamTieService'
import TeamTieLineupEditor from '../components/TeamTieLineupEditor.vue'
import TeamTieRubberCard from '../components/TeamTieRubberCard.vue'
import {
  getTeamTieStatusBadgeClasses,
  getTeamTieStatusLabel,
} from '../constants/teamTieStatus'
import {
  TEAM_TIE_RESULT_SAVED_MESSAGE,
  buildTeamTieResultContext,
  canStartTeamTieResultOpen,
  findTeamTieRubber,
  findTeamTieRubberByGameId,
  isLoadableTeamTieRubber,
  isTeamTieResultSessionActive,
  isTournamentRecordingBlocked,
  resolveTournamentRecordingState,
  teamTieResultContextMatchesGame,
  resolveTeamTieNextGameFailure,
  resolveTeamTieRefreshFailure,
  resolveTeamTieResultAdvance,
  shouldApplyOpenedTeamTieGame,
  shouldApplyTeamTieLoad,
} from '../utils/teamTieResultNavigation'

const route = useRoute()
const teamTieId = computed(() => route.params.id)
const { can } = usePermissions()
const canRecordResults = computed(() => can('matches.record_result'))

const teamTie = ref(null)
const isLoading = ref(false)
const errorMessage = ref('')
const openError = ref('')
const selectedRubber = ref(null)
const showLineupEditor = ref(false)
const resultRubber = ref(null)
const showResultModal = ref(false)
const resultGame = ref(null)
const tournamentStatus = ref('unknown')
const tournamentStatusCompetitionId = ref(null)
const tournamentFinished = computed(() => isTournamentRecordingBlocked(tournamentStatus.value))
const isRefreshingAfterSave = ref(false)
const isOpeningResult = ref(false)
const recordingLocked = ref(false)
const resultRefreshError = ref('')
const resultSession = ref(0)
const openRequest = ref(0)
const loadGeneration = ref(0)
const resultCancelled = ref(false)
const actionNotice = useTransientMessage()
const modalStatusNotice = useTransientMessage()

const navigation = computed(() => teamTie.value?.navigation ?? {})

const isBye = computed(() => teamTie.value?.is_bye === true)

const classifiedTeamLabel = computed(() => {
  const winner = teamTie.value?.winner?.display_name
  const entry1 = teamTie.value?.entry1?.display_name

  return winner || entry1 || 'Equipo clasificado'
})

const matchupLabel = computed(() => {
  if (isBye.value) {
    return classifiedTeamLabel.value
  }

  const entry1 = teamTie.value?.entry1?.display_name ?? 'Equipo 1'
  const entry2 = teamTie.value?.entry2?.display_name ?? 'Equipo 2'
  return `${entry1} vs ${entry2}`
})

const formatLabel = computed(() => {
  if (isBye.value) {
    return null
  }

  const name = teamTie.value?.format?.name ?? 'Formato'
  const victories = teamTie.value?.format?.victories_required ?? '?'
  return `${name} · primero en llegar a ${victories}`
})

const score = computed(() => teamTie.value?.score ?? { entry1: 0, entry2: 0 })

const scoreLabel = computed(() => {
  if (isBye.value) {
    return null
  }

  const entry1 = teamTie.value?.entry1?.display_name ?? 'Equipo 1'
  const entry2 = teamTie.value?.entry2?.display_name ?? 'Equipo 2'
  return `${entry1} ${score.value.entry1} - ${score.value.entry2} ${entry2}`
})

const isFinished = computed(() => teamTie.value?.status === 'finished')

const winnerLabel = computed(() => teamTie.value?.winner?.display_name ?? null)

const finishedAtLabel = computed(() => {
  const finishedAt = teamTie.value?.finished_at
  if (!finishedAt) {
    return null
  }

  return new Date(finishedAt).toLocaleString()
})

const statusLabel = computed(() => getTeamTieStatusLabel(teamTie.value?.status))

const roundLabel = computed(() => teamTie.value?.round ?? null)

const breadcrumbContext = computed(() => ({
  tournamentId: navigation.value.tournament_id,
  tournamentName: navigation.value.tournament_name,
  competitionId: navigation.value.competition_id,
  competitionName: navigation.value.competition_name,
  groupId: navigation.value.group_id,
  groupName: navigation.value.group_name,
  teamTieLabel: matchupLabel.value,
}))

const fallbackBackRoute = computed(() => {
  if (navigation.value.group_id) {
    const query = new URLSearchParams()

    if (navigation.value.competition_id) {
      query.set('competitionId', String(navigation.value.competition_id))
    }

    if (navigation.value.group_name) {
      query.set('groupName', navigation.value.group_name)
    }

    const queryString = query.toString()

    return `/groups/${navigation.value.group_id}${queryString ? `?${queryString}` : ''}`
  }

  if (navigation.value.competition_id) {
    return `/competitions/${navigation.value.competition_id}/bracket`
  }

  if (navigation.value.tournament_id) {
    return `/tournaments/${navigation.value.tournament_id}`
  }

  return '/tournaments'
})

const backButtonLabel = computed(() => {
  if (navigation.value.group_id) {
    return 'Volver al grupo'
  }

  if (navigation.value.bracket_id) {
    return 'Volver a la llave'
  }

  return 'Volver'
})

const printHref = computed(() => `/team-ties/${teamTieId.value}/print`)

const rubbers = computed(() => {
  const items = teamTie.value?.team_tie_games ?? []
  return [...items].sort((left, right) => left.slot_order - right.slot_order)
})

const resultContext = computed(() => {
  if (!showResultModal.value) {
    return null
  }

  const context = buildTeamTieResultContext(resultRubber.value, teamTie.value)

  if (context && resultGame.value?.id && !teamTieResultContextMatchesGame(context, resultGame.value)) {
    return null
  }

  return context
})

const recordDisabled = computed(() => isOpeningResult.value || isRefreshingAfterSave.value)

const eligibilityOptions = computed(() => ({
  canRecordResults: canRecordResults.value,
  tournamentFinished: tournamentFinished.value,
  tournamentStatus: tournamentStatus.value,
}))

const applyTournamentRecordingState = (next) => {
  tournamentStatus.value = next.status
  tournamentStatusCompetitionId.value = next.competitionId
}

const loadTournamentStatus = async (tie, requestedId, generation) => {
  const competitionId = tie?.competition_id ?? tie?.navigation?.competition_id ?? null
  const tournamentId = tie?.navigation?.tournament_id ?? null
  let resolvedStatus = null
  let fetchFailed = false

  try {
    if (competitionId) {
      const competition = await CompetitionService.show(competitionId)
      resolvedStatus = competition?.tournament_status ?? null
    }

    if (!resolvedStatus && tournamentId) {
      const tournament = await TournamentService.show(tournamentId)
      resolvedStatus = tournament?.status ?? null
    }

    if (!resolvedStatus) {
      fetchFailed = true
    }
  } catch {
    try {
      if (tournamentId) {
        const tournament = await TournamentService.show(tournamentId)
        resolvedStatus = tournament?.status ?? null
      }
    } catch {
      resolvedStatus = null
    }

    if (!resolvedStatus) {
      fetchFailed = true
    }
  }

  if (!shouldApplyTeamTieLoad(requestedId, teamTieId.value, generation, loadGeneration.value)) {
    return
  }

  applyTournamentRecordingState(
    resolveTournamentRecordingState({
      previousStatus: tournamentStatus.value,
      previousCompetitionId: tournamentStatusCompetitionId.value,
      competitionId: competitionId ?? (tournamentId != null ? `tournament:${tournamentId}` : null),
      tournamentStatus: resolvedStatus,
      fetchFailed,
    }),
  )
}

const loadTeamTie = async ({ silent = false } = {}) => {
  const requestedId = teamTieId.value
  const generation = ++loadGeneration.value

  if (!silent) {
    isLoading.value = true
    errorMessage.value = ''
  }

  try {
    const data = await TeamTieService.show(requestedId)

    if (!shouldApplyTeamTieLoad(requestedId, teamTieId.value, generation, loadGeneration.value)) {
      return null
    }

    teamTie.value = data
    await loadTournamentStatus(data, requestedId, generation)

    if (!shouldApplyTeamTieLoad(requestedId, teamTieId.value, generation, loadGeneration.value)) {
      return null
    }

    return data
  } catch (error) {
    if (!shouldApplyTeamTieLoad(requestedId, teamTieId.value, generation, loadGeneration.value)) {
      return null
    }

    if (!silent) {
      teamTie.value = null
      errorMessage.value =
        error?.response?.data?.message || 'No se pudo cargar el enfrentamiento.'
      return null
    }

    throw error
  } finally {
    if (!silent && generation === loadGeneration.value) {
      isLoading.value = false
    }
  }
}

const closeResultModal = () => {
  resultSession.value += 1
  openRequest.value += 1
  resultCancelled.value = true
  showResultModal.value = false
  resultRubber.value = null
  resultGame.value = null
  isRefreshingAfterSave.value = false
  isOpeningResult.value = false
  recordingLocked.value = false
  modalStatusNotice.clear()
  resultRefreshError.value = ''
}

const openLineupEditor = (rubber) => {
  selectedRubber.value = rubber
  showLineupEditor.value = true
}

const openResultModal = async (rubber) => {
  if (
    !canStartTeamTieResultOpen({
      opening: isOpeningResult.value,
      refreshing: isRefreshingAfterSave.value,
    })
  ) {
    return
  }

  if (!isLoadableTeamTieRubber(rubber, teamTie.value, eligibilityOptions.value) || !rubber?.game?.id) {
    return
  }

  const request = ++openRequest.value
  resultCancelled.value = false
  isOpeningResult.value = true
  openError.value = ''
  resultSession.value += 1
  modalStatusNotice.clear()
  resultRefreshError.value = ''
  recordingLocked.value = false

  try {
    const game = await GameService.show(rubber.game.id)

    if (!shouldApplyOpenedTeamTieGame(request, openRequest.value, resultCancelled.value)) {
      return
    }

    if (!game?.id) {
      openError.value = 'No se pudo cargar el partido para registrar el resultado.'
      return
    }

    const freshRubber =
      findTeamTieRubber(teamTie.value?.team_tie_games, rubber.id) ??
      findTeamTieRubberByGameId(teamTie.value?.team_tie_games, game.id) ??
      rubber

    resultGame.value = game
    resultRubber.value = freshRubber
    showResultModal.value = true
  } catch (error) {
    if (!shouldApplyOpenedTeamTieGame(request, openRequest.value, resultCancelled.value)) {
      return
    }

    openError.value =
      error?.response?.data?.message || 'No se pudo cargar el partido para registrar el resultado.'
  } finally {
    if (request === openRequest.value) {
      isOpeningResult.value = false
    }
  }
}

const handleLineupSaved = async () => {
  await loadTeamTie()
}

const handleModalDirtyChange = () => {
  modalStatusNotice.clear()
}

const applySavedGame = (game, rubber, tie) => {
  resultGame.value = game
  resultRubber.value = rubber
  if (rubber && tie) {
    resultRubber.value = findTeamTieRubber(tie.team_tie_games, rubber.id) ?? rubber
  }
}

const handleResultSaved = async (payload) => {
  const session = resultSession.value
  const savedGame = payload?.game ?? resultGame.value
  const savedRubber = resultRubber.value
  resultRefreshError.value = ''
  modalStatusNotice.clear()
  isRefreshingAfterSave.value = true

  try {
    const requestedId = teamTieId.value
    const fresh = await loadTeamTie({ silent: true })

    if (
      String(requestedId) !== String(teamTieId.value) ||
      !isTeamTieResultSessionActive(session, resultSession.value, showResultModal.value)
    ) {
      return
    }

    if (!fresh) {
      throw new Error('missing-tie')
    }

    let reconciled = savedGame
    const freshRubber =
      findTeamTieRubberByGameId(fresh.team_tie_games, savedGame?.id) ??
      findTeamTieRubber(fresh.team_tie_games, savedRubber?.id) ??
      savedRubber

    if (
      savedGame?.id &&
      freshRubber?.game?.status &&
      savedGame?.status &&
      freshRubber.game.status !== savedGame.status
    ) {
      reconciled = (await GameService.show(savedGame.id)) ?? savedGame

      if (!isTeamTieResultSessionActive(session, resultSession.value, showResultModal.value)) {
        return
      }
    } else if (savedGame?.id && !Array.isArray(savedGame?.sets)) {
      reconciled = (await GameService.show(savedGame.id)) ?? savedGame

      if (!isTeamTieResultSessionActive(session, resultSession.value, showResultModal.value)) {
        return
      }
    }

    const advance = resolveTeamTieResultAdvance({
      teamTie: fresh,
      rubbers: fresh.team_tie_games ?? [],
      savedGame: reconciled,
      savedRubber: freshRubber,
      canRecordResults: canRecordResults.value,
      tournamentFinished: tournamentFinished.value,
      canAdvance: canRecordResults.value && !tournamentFinished.value,
    })

    recordingLocked.value = Boolean(advance.lockRecording)

    if (advance.advanced) {
      try {
        const nextGameId = advance.selectedRubber?.game?.id
        const nextGame = nextGameId ? await GameService.show(nextGameId) : null

        if (!isTeamTieResultSessionActive(session, resultSession.value, showResultModal.value)) {
          return
        }

        if (!nextGame?.id) {
          throw new Error('incomplete-game')
        }

        const nextRubber =
          findTeamTieRubber(teamTie.value?.team_tie_games, advance.selectedRubber.id) ??
          findTeamTieRubberByGameId(teamTie.value?.team_tie_games, nextGame.id) ??
          advance.selectedRubber

        resultGame.value = nextGame
        resultRubber.value = nextRubber
      } catch {
        if (!isTeamTieResultSessionActive(session, resultSession.value, showResultModal.value)) {
          return
        }

        const failure = resolveTeamTieNextGameFailure(reconciled)
        applySavedGame(failure.selectedGame, freshRubber, fresh)
        resultRefreshError.value = failure.errorMessage
        return
      }
    } else {
      applySavedGame(advance.selectedGame, advance.selectedRubber, fresh)
    }

    modalStatusNotice.show(advance.statusMessage)
    actionNotice.show(TEAM_TIE_RESULT_SAVED_MESSAGE)
  } catch {
    if (!isTeamTieResultSessionActive(session, resultSession.value, showResultModal.value)) {
      return
    }

    let recovered = savedGame

    try {
      recovered = (await GameService.show(savedGame.id)) ?? savedGame
    } catch {
      recovered = savedGame
    }

    if (!isTeamTieResultSessionActive(session, resultSession.value, showResultModal.value)) {
      return
    }

    const failure = resolveTeamTieRefreshFailure(recovered)
    resultGame.value = failure.selectedGame
    resultRefreshError.value = failure.errorMessage
  } finally {
    if (session === resultSession.value) {
      isRefreshingAfterSave.value = false
    }
  }
}

onMounted(loadTeamTie)

watch(teamTieId, async (nextId, previousId) => {
  if (String(nextId) === String(previousId)) {
    return
  }

  closeResultModal()
  showLineupEditor.value = false
  selectedRubber.value = null
  teamTie.value = null
  tournamentStatus.value = 'unknown'
  tournamentStatusCompetitionId.value = null
  openError.value = ''
  actionNotice.clear()
  await loadTeamTie()
})

onUnmounted(() => {
  resultSession.value += 1
  openRequest.value += 1
  loadGeneration.value += 1
  resultCancelled.value = true
  showResultModal.value = false
  resultRubber.value = null
  resultGame.value = null
})
</script>

<template>
  <div class="space-y-6">
    <AppBreadcrumbs :context="breadcrumbContext" />

    <AppBackButton :fallback-to="fallbackBackRoute" :label="backButtonLabel" />

    <p v-if="isLoading" class="text-slate-600 dark:text-slate-300">Cargando enfrentamiento...</p>
    <p v-else-if="errorMessage" class="text-red-600 dark:text-red-400">{{ errorMessage }}</p>

    <template v-else-if="teamTie">
      <header class="space-y-3">
        <div class="flex flex-wrap items-center gap-2">
          <h1 class="text-2xl font-semibold text-slate-900 dark:text-slate-100">{{ matchupLabel }}</h1>
          <span
            class="inline-flex rounded-full px-2 py-0.5 text-xs font-medium"
            :class="getTeamTieStatusBadgeClasses(teamTie.status)"
          >
            {{ statusLabel }}
          </span>
          <RouterLink
            :to="printHref"
            class="ml-auto rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Imprimir encuentro
          </RouterLink>
        </div>

        <template v-if="isBye">
          <div
            class="rounded-md border border-violet-200 bg-violet-50 p-4 text-sm text-violet-900 dark:border-violet-900/60 dark:bg-violet-950/30 dark:text-violet-100"
          >
            <p class="font-semibold">Clasificado automáticamente</p>
            <p class="mt-1">
              Este equipo avanzó de ronda sin disputar el enfrentamiento.
            </p>
            <p v-if="roundLabel" class="mt-2 text-xs text-violet-800 dark:text-violet-200">
              Ronda: {{ roundLabel }}
            </p>
          </div>
        </template>

        <template v-else>
          <p class="text-lg font-medium text-slate-800 dark:text-slate-100">{{ scoreLabel }}</p>
          <p class="text-sm text-slate-600 dark:text-slate-300">{{ formatLabel }}</p>
          <p v-if="isFinished && winnerLabel" class="text-sm font-medium text-emerald-700 dark:text-emerald-300">
            Ganador: {{ winnerLabel }}
          </p>
          <p v-if="isFinished && finishedAtLabel" class="text-xs text-slate-500 dark:text-slate-400">
            Finalizado el {{ finishedAtLabel }}
          </p>
        </template>
      </header>

      <p v-if="actionNotice.message" class="text-sm text-emerald-700 dark:text-emerald-300">
        {{ actionNotice.message }}
      </p>
      <p v-if="openError" class="text-sm text-red-600 dark:text-red-400">{{ openError }}</p>

      <section v-if="!isBye" class="space-y-3">
        <h2 class="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Partidos del enfrentamiento
        </h2>

        <TeamTieRubberCard
          v-for="rubber in rubbers"
          :key="rubber.id"
          :rubber="rubber"
          :team-tie="teamTie"
          :tournament-finished="tournamentFinished"
          :record-disabled="recordDisabled"
          @edit-lineup="openLineupEditor"
          @record-result="openResultModal"
        />
      </section>
    </template>

    <TeamTieLineupEditor
      :show="showLineupEditor"
      :rubber="selectedRubber"
      :team-tie="teamTie"
      @close="showLineupEditor = false"
      @saved="handleLineupSaved"
    />

    <GameResultModal
      :show="showResultModal"
      :game="resultGame"
      :team-tie-context="resultContext"
      :recording-locked="recordingLocked"
      :status-message="modalStatusNotice.message"
      :error-message="resultRefreshError"
      :is-busy="isRefreshingAfterSave || isOpeningResult"
      @close="closeResultModal"
      @saved="handleResultSaved"
      @dirty-change="handleModalDirtyChange"
    />
  </div>
</template>
