import { memberDisplayName } from '../../competitions/utils/checkInPresentation.js'
import {
  isRegistrationsEditable,
  isStructureEditable,
  isTournamentFinished,
} from '../../competitions/utils/competitionStructure.js'
import { extractApiErrorMessage } from '../../shared/utils/extractApiErrorMessage.js'

export function canDeleteRegistration(competition, canManage) {
  return Boolean(
    competition &&
    canManage &&
    isRegistrationsEditable(competition) &&
    isStructureEditable(competition) &&
    !isTournamentFinished(competition),
  )
}

export function assignedRegistrationIds(groups) {
  return new Set((groups ?? []).flatMap(group =>
    (group.group_players ?? []).map(row => Number(row.competition_entry_id)),
  ))
}

export function checkedInNames(payload, id) {
  const entry = payload?.entries?.find(item => item.id === id)
  if (!entry?.members?.length) return null
  return entry.members.filter(member => member.checked_in).map(memberDisplayName)
}

export function deletionError(error) {
  if (error?.isForbidden || error?.response?.status === 403) {
    return 'No tenés permiso para eliminar inscripciones.'
  }
  if (error?.response?.status === 404) {
    return 'La inscripción ya no está disponible en esta competencia.'
  }
  return extractApiErrorMessage(error, 'No se pudo eliminar la inscripción.')
}
