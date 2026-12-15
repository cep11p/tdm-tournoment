export const TEAM_TIE_RESULT_SAVED_MESSAGE = 'Resultado registrado correctamente.'
export const TEAM_TIE_FINISHED_MESSAGE = 'El enfrentamiento ha finalizado.'
export const TEAM_TIE_MISSING_LINEUP_MESSAGE = 'Hay partidos pendientes con integrantes sin definir.'
export const TEAM_TIE_NO_MORE_LOADABLE_MESSAGE = 'No hay más partidos disponibles para cargar.'
export const TEAM_TIE_REFRESH_FAILED_MESSAGE =
  'El resultado fue registrado, pero no se pudo actualizar el enfrentamiento.'
export const TEAM_TIE_NEXT_GAME_FAILED_MESSAGE =
  'El resultado fue registrado, pero no se pudo cargar el siguiente partido.'

const OPERABLE_TEAM_TIE_STATUSES = new Set(['pending', 'ready', 'in_progress'])

export function isOperableTeamTie(teamTie) {
  if (!teamTie || teamTie.is_bye === true) {
    return false
  }

  return OPERABLE_TEAM_TIE_STATUSES.has(teamTie.status)
}

export function isTeamTieClosed(teamTie) {
  return teamTie?.status === 'finished' || teamTie?.status === 'cancelled'
}

export function belongsToCurrentTeamTie(rubber, teamTie) {
  if (!rubber || !teamTie?.id) {
    return false
  }

  if (rubber.team_tie_id == null) {
    return true
  }

  return Number(rubber.team_tie_id) === Number(teamTie.id)
}

export function isTournamentRecordingBlocked(tournamentStatus) {
  return tournamentStatus !== 'open'
}

export function resolveTournamentRecordingState({
  previousStatus = 'unknown',
  previousCompetitionId = null,
  competitionId = null,
  tournamentStatus = null,
  fetchFailed = false,
} = {}) {
  if (competitionId == null && tournamentStatus == null && !fetchFailed) {
    return { status: 'unknown', competitionId: null }
  }

  if (!fetchFailed && tournamentStatus) {
    return {
      status: tournamentStatus === 'finished' ? 'finished' : 'open',
      competitionId: competitionId ?? previousCompetitionId ?? null,
    }
  }

  if (
    fetchFailed &&
    previousCompetitionId != null &&
    competitionId != null &&
    String(previousCompetitionId) === String(competitionId) &&
    (previousStatus === 'open' || previousStatus === 'finished')
  ) {
    return { status: previousStatus, competitionId: previousCompetitionId }
  }

  return { status: 'unknown', competitionId: competitionId ?? null }
}

export function isLoadableTeamTieRubber(
  rubber,
  teamTie,
  { canRecordResults = true, tournamentFinished = false, tournamentStatus = null } = {},
) {
  if (!canRecordResults || tournamentFinished) {
    return false
  }

  if (tournamentStatus != null && isTournamentRecordingBlocked(tournamentStatus)) {
    return false
  }

  if (!isOperableTeamTie(teamTie) || !belongsToCurrentTeamTie(rubber, teamTie)) {
    return false
  }

  if (rubber.lineup_complete !== true) {
    return false
  }

  const game = rubber.game

  if (!game?.id) {
    return false
  }

  if (game.is_bye === true || game.status === 'not_needed') {
    return false
  }

  return game.status === 'pending' || game.status === 'in_progress'
}

export function compareBySlotOrder(left, right) {
  const leftSlot = left?.slot_order
  const rightSlot = right?.slot_order

  if (leftSlot != null && rightSlot != null && Number(leftSlot) !== Number(rightSlot)) {
    return Number(leftSlot) - Number(rightSlot)
  }

  if (leftSlot != null && rightSlot == null) {
    return -1
  }

  if (leftSlot == null && rightSlot != null) {
    return 1
  }

  return (Number(left?.id) || 0) - (Number(right?.id) || 0)
}

export function findTeamTieRubber(rubbers, rubberId) {
  if (rubberId == null) {
    return null
  }

  return (Array.isArray(rubbers) ? rubbers : []).find((rubber) => Number(rubber.id) === Number(rubberId)) ?? null
}

export function findTeamTieRubberByGameId(rubbers, gameId) {
  if (gameId == null) {
    return null
  }

  return (
    (Array.isArray(rubbers) ? rubbers : []).find((rubber) => Number(rubber?.game?.id) === Number(gameId)) ?? null
  )
}

export function findNextLoadableTeamTieRubber(
  rubbers,
  currentRubber,
  teamTie,
  options = {},
) {
  const currentId = currentRubber?.id
  const currentGameId = currentRubber?.game?.id

  return (
    (Array.isArray(rubbers) ? rubbers : [])
      .filter((rubber) => Number(rubber.id) !== Number(currentId))
      .filter((rubber) => currentGameId == null || Number(rubber?.game?.id) !== Number(currentGameId))
      .filter((rubber) => isLoadableTeamTieRubber(rubber, teamTie, options))
      .slice()
      .sort(compareBySlotOrder)[0] ?? null
  )
}

export function hasPendingRubbersWithoutLineup(rubbers, teamTie) {
  if (!isOperableTeamTie(teamTie)) {
    return false
  }

  return (Array.isArray(rubbers) ? rubbers : []).some((rubber) => {
    if (!belongsToCurrentTeamTie(rubber, teamTie) || rubber?.lineup_complete === true) {
      return false
    }

    const status = rubber?.game?.status

    return Boolean(rubber?.game?.id) && status !== 'finished' && status !== 'not_needed'
  })
}

export function teamTieCompletionMessage(teamTie, rubbers) {
  if (isTeamTieClosed(teamTie) || teamTie?.status === 'finished') {
    return TEAM_TIE_FINISHED_MESSAGE
  }

  if (hasPendingRubbersWithoutLineup(rubbers, teamTie)) {
    return TEAM_TIE_MISSING_LINEUP_MESSAGE
  }

  return TEAM_TIE_NO_MORE_LOADABLE_MESSAGE
}

export function resolveTeamTieRefreshFailure(savedGame) {
  return {
    selectedGame: savedGame ?? null,
    advanced: false,
    errorMessage: TEAM_TIE_REFRESH_FAILED_MESSAGE,
  }
}

export function resolveTeamTieNextGameFailure(savedGame) {
  return {
    selectedGame: savedGame ?? null,
    advanced: false,
    errorMessage: TEAM_TIE_NEXT_GAME_FAILED_MESSAGE,
  }
}

export function isTeamTieResultSessionActive(startedSession, currentSession, modalOpen) {
  return startedSession === currentSession && Boolean(modalOpen)
}

export function shouldApplyTeamTieLoad(requestedId, currentId, startedGeneration, currentGeneration) {
  return String(requestedId) === String(currentId) && startedGeneration === currentGeneration
}

export function canStartTeamTieResultOpen({ opening = false, refreshing = false } = {}) {
  return !opening && !refreshing
}

export function shouldApplyOpenedTeamTieGame(startedRequest, currentRequest, cancelled) {
  return startedRequest === currentRequest && !cancelled
}

function savedStatusMessage(completionMessage) {
  return completionMessage
    ? `${TEAM_TIE_RESULT_SAVED_MESSAGE} ${completionMessage}`
    : TEAM_TIE_RESULT_SAVED_MESSAGE
}

export function resolveTeamTieResultAdvance({
  teamTie,
  rubbers,
  savedGame,
  savedRubber = null,
  canRecordResults = true,
  tournamentFinished = false,
  canAdvance = true,
} = {}) {
  const freshRubber =
    findTeamTieRubberByGameId(rubbers, savedGame?.id) ??
    findTeamTieRubber(rubbers, savedRubber?.id) ??
    savedRubber ??
    null
  const gameStatus = savedGame?.status ?? freshRubber?.game?.status ?? null
  const options = {
    canRecordResults,
    tournamentFinished,
  }

  if (gameStatus === 'pending' || gameStatus === 'in_progress') {
    if (isTeamTieClosed(teamTie)) {
      return {
        selectedRubber: freshRubber,
        selectedGame: savedGame ?? null,
        advanced: false,
        stayedOnPartial: true,
        lockRecording: true,
        completionMessage: TEAM_TIE_FINISHED_MESSAGE,
        statusMessage: savedStatusMessage(TEAM_TIE_FINISHED_MESSAGE),
      }
    }

    return {
      selectedRubber: freshRubber,
      selectedGame: savedGame ?? null,
      advanced: false,
      stayedOnPartial: true,
      lockRecording: false,
      completionMessage: '',
      statusMessage: TEAM_TIE_RESULT_SAVED_MESSAGE,
    }
  }

  if (isTeamTieClosed(teamTie) || teamTie?.status === 'finished') {
    return {
      selectedRubber: freshRubber,
      selectedGame: savedGame ?? null,
      advanced: false,
      stayedOnPartial: false,
      lockRecording: true,
      completionMessage: TEAM_TIE_FINISHED_MESSAGE,
      statusMessage: savedStatusMessage(TEAM_TIE_FINISHED_MESSAGE),
    }
  }

  if (!canAdvance || !canRecordResults || tournamentFinished || gameStatus !== 'finished') {
    return {
      selectedRubber: freshRubber,
      selectedGame: savedGame ?? null,
      advanced: false,
      stayedOnPartial: false,
      lockRecording: isTeamTieClosed(teamTie),
      completionMessage: '',
      statusMessage: TEAM_TIE_RESULT_SAVED_MESSAGE,
    }
  }

  const nextRubber = findNextLoadableTeamTieRubber(rubbers, freshRubber, teamTie, options)

  if (nextRubber) {
    return {
      selectedRubber: nextRubber,
      selectedGame: null,
      advanced: true,
      stayedOnPartial: false,
      lockRecording: false,
      completionMessage: '',
      statusMessage: TEAM_TIE_RESULT_SAVED_MESSAGE,
    }
  }

  const completionMessage = teamTieCompletionMessage(teamTie, rubbers)

  return {
    selectedRubber: freshRubber,
    selectedGame: savedGame ?? null,
    advanced: false,
    stayedOnPartial: false,
    lockRecording: false,
    completionMessage,
    statusMessage: savedStatusMessage(completionMessage),
  }
}

function playerDisplayName(player) {
  const name = `${player?.first_name ?? ''} ${player?.last_name ?? ''}`.trim()
  return name || 'Sin asignar'
}

export function orderedLineupPlayers(players) {
  const list = Array.isArray(players) ? [...players] : []

  if (list.some((player) => player?.player_order != null)) {
    return list.sort((left, right) => Number(left?.player_order ?? 0) - Number(right?.player_order ?? 0))
  }

  return list
}

export function buildTeamTieResultContext(rubber, teamTie) {
  if (!rubber) {
    return null
  }

  const total = Array.isArray(teamTie?.team_tie_games) && teamTie.team_tie_games.length > 0
    ? teamTie.team_tie_games.length
    : Number(teamTie?.rubbers_total) || 0
  const modality = rubber.modality === 'doubles' ? 'Dobles' : 'Singles'
  const entry1Name = rubber.entry1?.display_name ?? teamTie?.entry1?.display_name ?? 'Equipo 1'
  const entry2Name = rubber.entry2?.display_name ?? teamTie?.entry2?.display_name ?? 'Equipo 2'

  return {
    rubberId: rubber.id ?? null,
    gameId: rubber.game?.id ?? null,
    slotOrder: rubber.slot_order ?? null,
    total,
    modality,
    heading: `Partido ${rubber.slot_order ?? '?'} de ${total || '?'} · ${modality}`,
    entry1Name,
    entry2Name,
    entry1Players: orderedLineupPlayers(rubber.lineup?.entry1).map(playerDisplayName),
    entry2Players: orderedLineupPlayers(rubber.lineup?.entry2).map(playerDisplayName),
    bestOf: rubber.game?.best_of ?? null,
    setsToWin: rubber.game?.sets_to_win ?? null,
  }
}

export function teamTieResultContextMatchesGame(context, game) {
  if (!context || !game?.id) {
    return false
  }

  return Number(context.gameId) === Number(game.id)
}
