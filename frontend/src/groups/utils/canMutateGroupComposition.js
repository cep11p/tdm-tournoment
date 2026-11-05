import { competitionHasGroupStage } from '../../competitions/constants/competitionFormats.js'
import { isTeamCompetition } from '../../shared/constants/competitionType.js'

export const GROUP_COMPOSITION_LOCKED_MESSAGE =
  'La composición de grupos está cerrada porque la llave ya fue generada.'

/**
 * Visibilidad de crear grupo / agregar integrante.
 * En singles/dobles no usa is_structure_editable: ese flag bloquea
 * regenerar/editar reglas, no la mutación tardía permitida mientras no haya llave.
 * En equipos la mutación tardía solo se admite mientras ningún partido haya
 * comenzado, que es lo que informa is_structure_editable. Quitar y mover
 * integrantes no está disponible en equipos (se controla en la vista).
 *
 * @param {object|null} competition
 * @param {{ hasBracket?: boolean }} [options]
 * @returns {boolean}
 */
export function canMutateGroupComposition(competition, { hasBracket = false } = {}) {
  if (!competition) {
    return false
  }

  if (!competitionHasGroupStage(competition)) {
    return false
  }

  if (hasBracket) {
    return false
  }

  if (competition.status_summary?.code === 'completed') {
    return false
  }

  if (isTeamCompetition(competition) && competition.is_structure_editable === false) {
    return false
  }

  return true
}

/**
 * @param {{ hasBracket?: boolean }} [options]
 * @returns {string|null}
 */
export function groupCompositionLockMessage({ hasBracket = false } = {}) {
  return hasBracket ? GROUP_COMPOSITION_LOCKED_MESSAGE : null
}
