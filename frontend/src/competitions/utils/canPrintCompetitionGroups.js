import { isScheduleNotRequiredByWithdrawals } from '../../groups/utils/buildGroupOperationalStatus.js'

const isActiveGroupPlayer = (groupPlayer) => (groupPlayer?.status ?? 'active') === 'active'

/**
 * Disponibilidad de "Imprimir grupos" (planilla de todos los grupos).
 * Replica BuildCompetitionGroupsPrintAction: cada grupo debe tener partidos
 * generados, salvo que haya quedado por bajas con 0 o 1 participantes activos
 * (no necesita partidos). Un grupo con 2 o más activos sin partidos tiene el
 * fixture pendiente y bloquea la impresión. No aplica a equipos.
 *
 * @param {{ groups?: Array<object>|null, games?: Array<object>|null, isTeam?: boolean }} [options]
 * @returns {boolean}
 */
export function canPrintCompetitionGroups({ groups = null, games = null, isTeam = false } = {}) {
  if (isTeam || !Array.isArray(groups) || groups.length === 0 || !Array.isArray(games)) {
    return false
  }

  return groups.every((group) => {
    if (games.some((game) => Number(game?.group_id) === Number(group?.id))) {
      return true
    }

    const groupPlayers = Array.isArray(group?.group_players) ? group.group_players : []

    return isScheduleNotRequiredByWithdrawals({
      participantCount: groupPlayers.length,
      activeParticipantCount: groupPlayers.filter(isActiveGroupPlayer).length,
    })
  })
}
