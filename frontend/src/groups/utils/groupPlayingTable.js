import { competitionHasGroupStage } from '../../competitions/constants/competitionFormats.js'
import { buildBusyPlayers, describeWarning } from '../../tournaments/utils/tableAllocation.js'

/**
 * Asignación automática de mesas: singles y dobles con fase de grupos
 * (equipos queda fuera de TABLES-3).
 */
export function supportsGroupTableAllocation(competition) {
  return ['singles', 'doubles'].includes(competition?.type) && competitionHasGroupStage(competition)
}

/**
 * La respuesta corresponde al grupo que se muestra (evita que una lectura
 * pendiente del grupo anterior pise al nuevo).
 */
export function isStatusForGroup(payload, groupId) {
  return payload != null && Number(payload.group_id) === Number(groupId)
}

const STATE_VIEWS = {
  playing: { label: 'Jugando', tone: 'success' },
  waiting: { label: 'Esperando mesa', tone: 'info' },
  blocked: { label: 'Esperando: jugadores ocupados', tone: 'warning' },
  not_ready: { label: 'Todavía no puede recibir mesa', tone: 'neutral' },
  finished: { label: 'Grupo finalizado', tone: 'neutral' },
}

/**
 * Estado individual del grupo (contrato `table-status`) listo para mostrar.
 */
export function buildGroupTableStatusView(status) {
  if (!status) {
    return null
  }

  const state = status.state ?? null
  const stateView = STATE_VIEWS[state] ?? { label: 'Sin información de mesa', tone: 'neutral' }
  const table = status.playing_table ?? null
  const exception = status.check_in_exception ?? null
  const reasons = Array.isArray(status.reasons) ? status.reasons : []
  const reasonCodes = reasons.map((reason) => reason.code)
  const queuePosition = status.queue_position ?? null
  const inQueue = queuePosition !== null && !table
  const paused = Boolean(status.tournament_paused)

  return {
    state,
    stateLabel: stateView.label,
    tone: stateView.tone,
    tableName: table?.display_name ?? null,
    tableId: table?.id ?? null,
    assignedAt: status.assigned_at ?? null,
    queuedAt: status.queued_at ?? null,
    queuePosition: inQueue ? queuePosition : null,
    queueLabel: inQueue ? `Turno ${queuePosition} en la espera` : null,
    pausedNotice:
      paused && inQueue
        ? 'La asignación de mesas está en pausa: el grupo recibirá mesa cuando se reanude.'
        : null,
    reasons: reasons.map((reason) => reason.message).filter(Boolean),
    missingCheckIns: (status.missing_check_ins ?? []).map((entry) => entry.display_name).filter(Boolean),
    busyPlayers: buildBusyPlayers(status.busy_players),
    exception: exception
      ? { grantedAt: exception.granted_at ?? null, grantedBy: exception.granted_by?.name ?? null }
      : null,
    warnings: (status.warnings ?? []).map((warning) => describeWarning(warning)),
    canMove: Boolean(table),
    // La habilitación sirve para grupos sin mesa con participantes sin acreditar.
    canGrantException: !exception && !table && reasonCodes.includes('pending_check_in'),
    canRevokeException: Boolean(exception) && !table,
  }
}

export function groupTableToneClasses(tone) {
  switch (tone) {
    case 'success':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200'
    case 'info':
      return 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200'
    case 'warning':
      return 'bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200'
    default:
      return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
  }
}
