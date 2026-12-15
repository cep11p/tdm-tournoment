export const BRACKET_RESULT_SAVED_MESSAGE = 'Resultado registrado correctamente.'
export const BRACKET_ROUND_COMPLETE_MESSAGE = 'Todos los partidos de esta ronda están cargados.'
export const BRACKET_COMPLETE_MESSAGE = 'Todos los partidos de la llave están cargados.'
export const BRACKET_NO_MORE_LOADABLE_MESSAGE = 'No hay más partidos disponibles para cargar.'
export const BRACKET_REFRESH_FAILED_MESSAGE =
  'El resultado fue registrado, pero no se pudo actualizar la llave.'

export function isThirdPlaceGame(game) {
  return game?.bracket_purpose === 'third_place'
}

export function isFinalGame(game) {
  return Boolean(game) && !isThirdPlaceGame(game) && game.round === 'Final'
}

function hasDefinedSide(side, legacyPlayer) {
  if (side?.competition_entry_id) {
    return true
  }

  return Boolean(legacyPlayer?.id)
}

export function hasBothParticipants(game) {
  return hasDefinedSide(game?.side1, game?.player1) && hasDefinedSide(game?.side2, game?.player2)
}

export function isLoadableBracketGame(game) {
  if (!game || game.isTeamTie === true) {
    return false
  }

  if (game.is_bye === true) {
    return false
  }

  if (game.status !== 'pending' && game.status !== 'in_progress') {
    return false
  }

  return hasBothParticipants(game)
}

export function compareByBracketMatch(left, right) {
  const leftMatch = left?.bracket_match
  const rightMatch = right?.bracket_match

  if (leftMatch != null && rightMatch != null && Number(leftMatch) !== Number(rightMatch)) {
    return Number(leftMatch) - Number(rightMatch)
  }

  if (leftMatch != null && rightMatch == null) {
    return -1
  }

  if (leftMatch == null && rightMatch != null) {
    return 1
  }

  return (Number(left?.id) || 0) - (Number(right?.id) || 0)
}

export function compareByBracketOrder(left, right) {
  const leftRound = left?.bracket_round
  const rightRound = right?.bracket_round

  if (leftRound != null && rightRound != null && Number(leftRound) !== Number(rightRound)) {
    return Number(leftRound) - Number(rightRound)
  }

  return compareByBracketMatch(left, right)
}

function belongsToCurrentBracket(game, context, currentGame) {
  if (!game || game.isTeamTie === true || game.group_id != null) {
    return false
  }

  const bracketId = context?.bracketId ?? currentGame?.bracket_id

  if (bracketId != null) {
    if (game.bracket_id == null || Number(game.bracket_id) !== Number(bracketId)) {
      return false
    }
  }

  const competitionId = context?.competitionId ?? currentGame?.competition_id

  if (competitionId != null && game.competition_id != null) {
    if (Number(game.competition_id) !== Number(competitionId)) {
      return false
    }
  }

  return true
}

function gamesForBracket(games, context, currentGame) {
  return (Array.isArray(games) ? games : []).filter((game) =>
    belongsToCurrentBracket(game, context, currentGame),
  )
}

export function findBracketGame(games, gameId) {
  if (gameId == null) {
    return null
  }

  return (Array.isArray(games) ? games : []).find((game) => Number(game.id) === Number(gameId)) ?? null
}

function loadableCandidates(games, currentGame, context) {
  const currentId = currentGame?.id

  return gamesForBracket(games, context, currentGame)
    .filter((game) => Number(game.id) !== Number(currentId))
    .filter(isLoadableBracketGame)
}

export function findNextLoadableBracketGame(games, currentGame, context = {}) {
  if (!currentGame) {
    return null
  }

  const candidates = loadableCandidates(games, currentGame, context)

  if (isThirdPlaceGame(currentGame)) {
    return candidates.find(isFinalGame) ?? null
  }

  if (isFinalGame(currentGame)) {
    return candidates.find(isThirdPlaceGame) ?? null
  }

  const currentRound = currentGame.bracket_round ?? null
  const sameRound = candidates
    .filter((game) => !isThirdPlaceGame(game))
    .filter((game) =>
      currentRound == null ? game.bracket_round == null : Number(game.bracket_round) === Number(currentRound),
    )
    .slice()
    .sort(compareByBracketMatch)

  if (sameRound.length > 0) {
    return sameRound[0]
  }

  if (currentRound == null) {
    return null
  }

  const laterRounds = candidates
    .filter((game) => !isThirdPlaceGame(game))
    .filter((game) => game.bracket_round != null && Number(game.bracket_round) > Number(currentRound))
    .slice()
    .sort(compareByBracketOrder)

  return laterRounds[0] ?? null
}

function isRoundComplete(games, currentGame, context) {
  if (!currentGame || isThirdPlaceGame(currentGame) || isFinalGame(currentGame)) {
    return false
  }

  const round = currentGame.bracket_round

  if (round == null) {
    return false
  }

  const roundGames = gamesForBracket(games, context, currentGame).filter(
    (game) => !isThirdPlaceGame(game) && Number(game.bracket_round) === Number(round),
  )

  return (
    roundGames.length > 0 &&
    roundGames.every((game) => game.is_bye === true || game.status === 'finished')
  )
}

function hasNextRoundGenerated(games, currentGame, context) {
  const round = currentGame?.bracket_round

  if (round == null) {
    return false
  }

  return gamesForBracket(games, context, currentGame).some(
    (game) => !isThirdPlaceGame(game) && Number(game.bracket_round) === Number(round) + 1,
  )
}

export function isBracketFullyLoaded(games, context = {}, currentGame = null) {
  const playable = gamesForBracket(games, context, currentGame).filter(
    (game) => game.is_bye !== true && game.isTeamTie !== true,
  )

  if (playable.length === 0) {
    return false
  }

  const finalGame = playable.find(isFinalGame)

  if (!finalGame || finalGame.status !== 'finished') {
    return false
  }

  const thirdPlace = playable.find(isThirdPlaceGame)

  if (thirdPlace && thirdPlace.status !== 'finished') {
    return false
  }

  return !playable.some(isLoadableBracketGame)
}

export function bracketCompletionMessage(games, currentGame, context = {}) {
  if (isBracketFullyLoaded(games, context, currentGame)) {
    return BRACKET_COMPLETE_MESSAGE
  }

  if (isRoundComplete(games, currentGame, context) && !hasNextRoundGenerated(games, currentGame, context)) {
    return BRACKET_ROUND_COMPLETE_MESSAGE
  }

  return BRACKET_NO_MORE_LOADABLE_MESSAGE
}

export function resolveBracketRefreshFailure(savedGame) {
  return {
    selectedGame: savedGame ?? null,
    advanced: false,
    errorMessage: BRACKET_REFRESH_FAILED_MESSAGE,
  }
}

export function isBracketResultSessionActive(startedSession, currentSession, selectedGame) {
  return startedSession === currentSession && Boolean(selectedGame)
}

export function resolveBracketResultAdvance({
  games,
  savedGame,
  bracketId = null,
  competitionId = null,
  canAdvance = true,
} = {}) {
  const context = { bracketId, competitionId }
  const freshSavedGame = findBracketGame(games, savedGame?.id) ?? savedGame ?? null

  if (!freshSavedGame) {
    return {
      selectedGame: savedGame ?? null,
      advanced: false,
      stayedOnPartial: false,
      completionMessage: '',
      statusMessage: BRACKET_RESULT_SAVED_MESSAGE,
    }
  }

  if (freshSavedGame.status === 'pending' || freshSavedGame.status === 'in_progress') {
    return {
      selectedGame: freshSavedGame,
      advanced: false,
      stayedOnPartial: true,
      completionMessage: '',
      statusMessage: BRACKET_RESULT_SAVED_MESSAGE,
    }
  }

  if (!canAdvance || freshSavedGame.status !== 'finished') {
    return {
      selectedGame: freshSavedGame,
      advanced: false,
      stayedOnPartial: false,
      completionMessage: '',
      statusMessage: BRACKET_RESULT_SAVED_MESSAGE,
    }
  }

  const nextGame = findNextLoadableBracketGame(games, freshSavedGame, context)

  if (nextGame) {
    return {
      selectedGame: nextGame,
      advanced: true,
      stayedOnPartial: false,
      completionMessage: '',
      statusMessage: BRACKET_RESULT_SAVED_MESSAGE,
    }
  }

  const completionMessage = bracketCompletionMessage(games, freshSavedGame, context)

  return {
    selectedGame: freshSavedGame,
    advanced: false,
    stayedOnPartial: false,
    completionMessage,
    statusMessage: `${BRACKET_RESULT_SAVED_MESSAGE} ${completionMessage}`,
  }
}
