import { APP_BRAND_TITLE } from '../../shared/constants/navigation.js'
import { visibleCategory } from './publicCompetitionDisplay.js'

export const PUBLIC_BASE_TITLE = APP_BRAND_TITLE

const UNAVAILABLE = 'Consulta no disponible'
const FAILED = 'Error de consulta'

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function join(...parts) {
  return [...parts.map(text).filter(Boolean), PUBLIC_BASE_TITLE].join(' | ')
}

function failure(errorKind) {
  return errorKind === 'unavailable' || errorKind === 'unavailable_competition' ? UNAVAILABLE : FAILED
}

export function publicTournamentTitle({ tournament = null, errorKind = '', isLoading = false } = {}) {
  if (tournament && text(tournament.name)) {
    return join(tournament.name)
  }

  if (errorKind) {
    return join(failure(errorKind))
  }

  return join(isLoading ? 'Cargando torneo' : '')
}

export function publicCompetitionTitle({ tournament = null, competition = null, errorKind = '', isLoading = false } = {}) {
  const tournamentName = text(tournament?.name)

  if (tournamentName && competition && text(competition.name)) {
    const category = visibleCategory(competition)

    return join(category ? `${text(competition.name)} · ${category}` : competition.name, tournamentName)
  }

  if (errorKind) {
    return join(failure(errorKind), tournamentName)
  }

  return join(isLoading || !tournamentName ? 'Cargando competencia' : '', tournamentName)
}

export function publicUnavailableTitle() {
  return join(UNAVAILABLE)
}
