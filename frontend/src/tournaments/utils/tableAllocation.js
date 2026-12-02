/**
 * Vista general de la asignación automática de mesas de un torneo (contrato
 * `table-allocation`). Traduce el payload a textos para organizadores: no
 * expone códigos técnicos.
 */

export const ALLOCATION_POLL_INTERVAL_MS = 25_000

/** Panel «Mesa del grupo»: cada lectura arma el estado del torneo completo. */
export const GROUP_STATUS_POLL_INTERVAL_MS = 30_000

// Estados de Tournament que admiten acciones sobre las mesas.
const MUTABLE_TOURNAMENT_STATUSES = new Set(['draft', 'in_progress'])

/**
 * Acciones sobre mesas solo con el estado del torneo conocido y abierto:
 * mientras se carga (null) no se muestran.
 */
export function canOperateTournamentTables(tournamentStatus) {
  return MUTABLE_TOURNAMENT_STATUSES.has(tournamentStatus)
}

export const TABLE_STATUS = Object.freeze({
  OCCUPIED: 'occupied',
  FREE: 'free',
  INACTIVE: 'inactive',
})

const TABLE_STATUS_LABELS = {
  [TABLE_STATUS.OCCUPIED]: 'Ocupada',
  [TABLE_STATUS.FREE]: 'Libre',
  [TABLE_STATUS.INACTIVE]: 'Fuera de servicio',
}

const QUEUE_STATE_LABELS = {
  waiting: 'Esperando mesa',
  blocked: 'Jugadores ocupados',
}

const asArray = (value) => (Array.isArray(value) ? value : [])

/**
 * Permisos de la vista. La lectura y los traslados requieren groups.manage;
 * falla, pausa, reanudación y recálculo, tournaments.manage. Sin el estado
 * del torneo (cargando o error) o con el torneo finalizado no hay acciones.
 */
export function buildAllocationPermissions(can, { tournamentStatus = null } = {}) {
  const check = typeof can === 'function' ? can : () => false
  const canView = Boolean(check('groups.manage'))
  const open = canOperateTournamentTables(tournamentStatus)

  return {
    canView,
    canMoveGroups: canView && open,
    canManageAllocation: canView && open && Boolean(check('tournaments.manage')),
  }
}

/**
 * Índice id de grupo → identidad legible, a partir de mesas, espera y no listos.
 */
export function buildGroupIndex(overview) {
  const index = new Map()

  for (const table of asArray(overview?.tables)) {
    if (table?.group) {
      index.set(Number(table.group.id), {
        groupId: Number(table.group.id),
        groupName: table.group.name,
        competitionId: table.group.competition_id,
        competitionName: table.group.competition_name,
        tableName: table.display_name,
      })
    }
  }

  for (const item of [...asArray(overview?.queue), ...asArray(overview?.not_ready)]) {
    if (!index.has(Number(item?.group_id))) {
      index.set(Number(item.group_id), {
        groupId: Number(item.group_id),
        groupName: item.group_name,
        competitionId: item.competition_id,
        competitionName: item.competition_name,
        tableName: null,
      })
    }
  }

  return index
}

export function describeGroup(identity) {
  if (!identity) {
    return 'un grupo'
  }

  return identity.competitionName
    ? `${identity.groupName} (${identity.competitionName})`
    : identity.groupName
}

/**
 * Dónde está jugando un jugador ocupado: «Grupo B · Primera · Mesa 2».
 */
export function describeBusyLocation(busyIn) {
  if (!busyIn) {
    return 'otro grupo'
  }

  return [busyIn.group_name, busyIn.competition_name, busyIn.playing_table?.display_name]
    .filter(Boolean)
    .join(' · ')
}

export function buildBusyPlayers(busyPlayers) {
  return asArray(busyPlayers).map((busy) => ({
    playerId: busy.player_id,
    name: busy.display_name || 'Jugador',
    location: describeBusyLocation(busy.busy_in),
  }))
}

export function buildTableCards(overview) {
  return asArray(overview?.tables).map((table) => {
    const status = table.group
      ? TABLE_STATUS.OCCUPIED
      : table.active
        ? TABLE_STATUS.FREE
        : TABLE_STATUS.INACTIVE

    return {
      id: table.id,
      number: table.number,
      displayName: table.display_name,
      active: Boolean(table.active),
      status,
      statusLabel: TABLE_STATUS_LABELS[status],
      group: table.group
        ? {
            id: table.group.id,
            name: table.group.name,
            competitionId: table.group.competition_id,
            competitionName: table.group.competition_name,
            assignedAt: table.group.assigned_at ?? null,
            hasException: Boolean(table.group.check_in_exception),
            openGamesCount: Number(table.group.open_games_count ?? 0),
            disputableGamesCount: Number(table.group.disputable_games_count ?? 0),
          }
        : null,
    }
  })
}

export function buildAllocationSummary(overview) {
  const cards = buildTableCards(overview)
  const queue = asArray(overview?.queue)

  return {
    occupied: cards.filter((card) => card.status === TABLE_STATUS.OCCUPIED).length,
    free: cards.filter((card) => card.status === TABLE_STATUS.FREE).length,
    inactive: cards.filter((card) => card.status === TABLE_STATUS.INACTIVE).length,
    waiting: queue.filter((item) => item.state !== 'blocked').length,
    blocked: queue.filter((item) => item.state === 'blocked').length,
    notReady: asArray(overview?.not_ready).length,
  }
}

/**
 * Cola de espera en orden de prioridad, con los grupos bloqueados incluidos.
 */
export function buildQueueItems(overview) {
  return asArray(overview?.queue).map((item) => ({
    position: item.position,
    groupId: item.group_id,
    groupName: item.group_name,
    competitionId: item.competition_id,
    competitionName: item.competition_name,
    waitingSince: item.queued_at ?? null,
    blocked: item.state === 'blocked',
    stateLabel: QUEUE_STATE_LABELS[item.state] ?? 'En espera',
    hasException: Boolean(item.check_in_exception),
    busyPlayers: buildBusyPlayers(item.busy_players),
  }))
}

/**
 * Grupos con partidos pendientes que todavía no pueden entrar en la espera.
 */
export function buildNotReadyItems(overview) {
  return asArray(overview?.not_ready).map((item) => ({
    groupId: item.group_id,
    groupName: item.group_name,
    competitionId: item.competition_id,
    competitionName: item.competition_name,
    hasException: Boolean(item.check_in_exception),
    reasons: asArray(item.reasons).map((reason) => reason.message).filter(Boolean),
    missingCheckIns: asArray(item.missing_check_ins).map((entry) => entry.display_name).filter(Boolean),
  }))
}

/**
 * Advertencias en lenguaje del organizador. `groupIndex` (opcional) permite
 * nombrar los grupos involucrados.
 */
export function describeWarning(warning, groupIndex = new Map()) {
  switch (warning?.code) {
    case 'player_conflict': {
      const name = warning.display_name || 'Un jugador'
      const groups = asArray(warning.group_ids)
        .map((id) => groupIndex.get(Number(id)))
        .filter(Boolean)
        .map(describeGroup)

      return groups.length > 0
        ? `${name} tiene partidos pendientes en grupos que están jugando a la vez: ${groups.join(' y ')}.`
        : `${name} tiene partidos pendientes en otro grupo que también está jugando.`
    }

    case 'no_disputable_games': {
      const identity = groupIndex.get(Number(warning.group_id))
      const subject = identity ? describeGroup(identity) : 'El grupo'

      return `${subject} tiene mesa pero ningún partido se puede jugar: faltan participantes por acreditar.`
    }

    default:
      return 'Hay una situación en la asignación de mesas que requiere revisión.'
  }
}

export function buildWarningMessages(overview) {
  const index = buildGroupIndex(overview)

  return asArray(overview?.warnings).map((warning, position) => ({
    key: `${warning?.code ?? 'warning'}-${warning?.player_id ?? warning?.group_id ?? ''}-${position}`,
    message: describeWarning(warning, index),
  }))
}

/**
 * Mesas activas sin grupo: destinos válidos para un traslado o una falla.
 */
export function listFreeTables(tables, { excludeTableId = null } = {}) {
  return asArray(tables)
    .filter((table) => table?.active && !table.group && Number(table.id) !== Number(excludeTableId))
    .map((table) => ({ id: table.id, displayName: table.display_name }))
}

/**
 * Acciones generales del organizador sobre la asignación. `method` es el
 * método de TableAllocationService.
 */
export const ALLOCATION_ACTIONS = Object.freeze({
  pause: {
    method: 'pause',
    title: 'Pausar asignación de mesas',
    description:
      'Mientras esté en pausa, ningún grupo recibe mesa automáticamente. Los grupos que ya juegan conservan su mesa y los que esperan mantienen su turno.',
    confirmLabel: 'Pausar',
    pendingLabel: 'Pausando...',
    successMessage: 'Asignación de mesas en pausa.',
    errorMessage: 'No se pudo pausar la asignación de mesas.',
  },
  resume: {
    method: 'resume',
    title: 'Reanudar asignación de mesas',
    description:
      'Las mesas libres se asignan enseguida a los grupos en espera, respetando su turno.',
    confirmLabel: 'Reanudar',
    pendingLabel: 'Reanudando...',
    successMessage: 'Asignación de mesas reanudada.',
    errorMessage: 'No se pudo reanudar la asignación de mesas.',
  },
  recalculate: {
    method: 'recalculate',
    title: 'Recalcular asignación de mesas',
    description:
      'Vuelve a revisar el estado de todos los grupos y libera o asigna mesas si quedó algo pendiente. No traslada grupos que ya están jugando. Con la asignación en pausa solo libera mesas.',
    confirmLabel: 'Recalcular',
    pendingLabel: 'Recalculando...',
    successMessage: 'Asignación de mesas recalculada.',
    errorMessage: 'No se pudo recalcular la asignación de mesas.',
  },
})

/**
 * Acciones generales disponibles según la pausa.
 */
export function availableAllocationActions(overview) {
  return overview?.paused ? ['resume', 'recalculate'] : ['pause', 'recalculate']
}

/**
 * Tras refrescar las mesas en el modal de falla: conserva el destino si sigue
 * libre; si no, lo limpia, y sin mesas libres vuelve a «devolver a la espera».
 */
export function reconcileFailureTarget({ freeTables, targetTableId, mode }) {
  const tables = asArray(freeTables)
  const stillFree = tables.some((table) => Number(table.id) === Number(targetTableId))

  return {
    targetTableId: stillFree ? targetTableId : null,
    mode: tables.length === 0 ? 'queue' : mode,
  }
}

/**
 * El catálogo rechazó desactivar una mesa porque un grupo la usa: se ofrece
 * ir a «Mesas en juego», donde está «Reportar falla».
 */
export function isAssignedTableDeactivationError(error, { deactivating = false } = {}) {
  const errors = error?.response?.data?.errors

  return (
    deactivating &&
    error?.response?.status === 422 &&
    Array.isArray(errors?.playing_table) &&
    errors.playing_table.length > 0
  )
}

export const ASSIGNED_TABLE_DEACTIVATION_STANDBY_MESSAGE =
  'No se puede desactivar la mesa porque conserva una asignación a un grupo.'

/**
 * Con la asignación habilitada, el rechazo ofrece ir a «Mesas en juego».
 * Si no lo está, se explica el bloqueo y no se sugiere esa acción.
 * `message` null deja el texto que devolvió el catálogo.
 */
export function assignedTableCatalogFeedback(
  error,
  { deactivating = false, allocationEnabled = false } = {},
) {
  if (!isAssignedTableDeactivationError(error, { deactivating })) {
    return { showHint: false, message: null }
  }

  if (allocationEnabled) {
    return { showHint: true, message: null }
  }

  return { showHint: false, message: ASSIGNED_TABLE_DEACTIVATION_STANDBY_MESSAGE }
}

/** Botones de las tarjetas de mesa: más altos en pantallas chicas. */
export const TABLE_CARD_BUTTON_CLASSES =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md border px-3 py-2 text-sm font-medium sm:min-h-0 sm:px-2 sm:py-1 sm:text-xs'

export function queuePositionLabel(position) {
  return `Turno ${position}`
}

/**
 * Mensaje de éxito tras reportar una falla.
 */
export function describeFailureResult({ tableName, groupName = null, targetName = null }) {
  const base = `${tableName} quedó fuera de servicio.`

  if (!groupName) {
    return base
  }

  return targetName
    ? `${base} ${groupName} pasó a ${targetName}.`
    : `${base} ${groupName} volvió a la espera conservando su turno.`
}

/**
 * Enlace al detalle del grupo (la vista necesita la competencia y el nombre).
 */
export function groupDetailLink({ groupId, competitionId, groupName }) {
  const query = new URLSearchParams()

  if (competitionId) {
    query.set('competitionId', String(competitionId))
  }

  if (groupName) {
    query.set('groupName', groupName)
  }

  const search = query.toString()

  return `/groups/${groupId}${search ? `?${search}` : ''}`
}

export function formatTimeOfDay(isoString) {
  if (!isoString) {
    return null
  }

  const date = new Date(isoString)

  if (Number.isNaN(date.getTime())) {
    return null
  }

  return new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit' }).format(date)
}

/** Hora con segundos (HH:MM:SS) para «Actualizado a las…». */
export function formatClockTime(isoString) {
  if (!isoString) {
    return null
  }

  const date = new Date(isoString)

  if (Number.isNaN(date.getTime())) {
    return null
  }

  return new Intl.DateTimeFormat('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date)
}

/** «Esperando desde hace 5 min». */
export function formatWaitingSince(isoString, now = Date.now()) {
  const elapsed = formatElapsed(isoString, now)

  return elapsed ? `Esperando desde ${elapsed}` : null
}

/**
 * Tiempo transcurrido legible: «hace un momento», «hace 5 min», «hace 1 h 20 min».
 */
export function formatElapsed(isoString, now = Date.now()) {
  if (!isoString) {
    return null
  }

  const since = new Date(isoString).getTime()

  if (Number.isNaN(since)) {
    return null
  }

  const minutes = Math.floor(Math.max(0, now - since) / 60_000)

  if (minutes < 1) {
    return 'hace un momento'
  }

  if (minutes < 60) {
    return `hace ${minutes} min`
  }

  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60

  return rest === 0 ? `hace ${hours} h` : `hace ${hours} h ${rest} min`
}
