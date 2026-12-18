import { PUBLIC_BRACKET_UNAVAILABLE } from './publicBracket.js'

const GROUPS = { section: 'groups', label: 'Ver grupos' }
const KNOCKOUT = { section: 'knockout', label: 'Ver eliminatorias' }
const RESULTS = { section: 'results', label: 'Ver resultados' }

// Combinaciones de status y stage que publica PublicCompetitionPresentation.
const PROGRESS = {
  'upcoming:': { message: 'La competencia todavía no comenzó.', action: null },
  'upcoming:group_stage': {
    message: 'Los grupos ya están armados. La fase de grupos todavía no comenzó.',
    action: GROUPS,
  },
  'upcoming:knockout': { message: 'Las eliminatorias todavía no comenzaron.', action: KNOCKOUT },
  'in_progress:group_stage': { message: 'Se está jugando la fase de grupos.', action: GROUPS },
  'in_progress:awaiting_knockout': {
    message: 'La fase de grupos terminó. Las eliminatorias todavía no comenzaron.',
    action: GROUPS,
  },
  'in_progress:knockout': { message: 'Se están jugando las eliminatorias.', action: KNOCKOUT },
  'completed:': { message: 'La competencia finalizó.', action: RESULTS },
  'not_played:': { message: 'Esta competencia no se disputó.', action: null },
}

export function publicCompetitionProgress(competition) {
  const status = competition?.status?.code
  const stage = competition?.stage?.code ?? ''
  const entry = typeof status === 'string' ? PROGRESS[`${status}:${stage}`] : null

  if (!entry) {
    return null
  }

  const hasGroupStage = competition?.format?.has_group_stage === true
  const action = entry.action?.section === 'groups' && !hasGroupStage ? null : entry.action

  return { message: entry.message, action }
}

export function isNotPlayed(competition) {
  return competition?.status?.code === 'not_played'
}

const EMPTY = {
  groups: ['Todavía no hay grupos para consultar.', 'Esta competencia no se disputó. No hay grupos para consultar.'],
  games: ['Todavía no hay partidos para consultar.', 'No hay partidos para consultar.'],
  standings: ['Todavía no hay posiciones para consultar.', 'No hay posiciones para consultar.'],
  bracket: [PUBLIC_BRACKET_UNAVAILABLE, 'Esta competencia no se disputó. No hay llave eliminatoria para consultar.'],
}

export function publicEmptyMessage(subject, notPlayed = false) {
  const pair = EMPTY[subject]

  return pair ? pair[notPlayed ? 1 : 0] : ''
}
