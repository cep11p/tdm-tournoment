export const TEAM_RUBBER_MISSING_LINEUP_MESSAGE =
  'Este partido todavía no tiene sus integrantes definidos.'

export function isInternalTeamGame(game) {
  return Boolean(game?.team_tie_game)
}

export function teamRubberMissingLineup(game) {
  return isInternalTeamGame(game) && game.team_tie_game.lineup_complete !== true
}

export function canRecordGameSet(game, { canRecordResults = false } = {}) {
  if (!game || !canRecordResults) {
    return false
  }

  if (game.is_bye === true || game.status === 'finished' || game.status === 'not_needed') {
    return false
  }

  if (teamRubberMissingLineup(game)) {
    return false
  }

  return true
}
