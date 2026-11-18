import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  ALLOCATION_ACTIONS,
  TABLE_CARD_BUTTON_CLASSES,
  TABLE_STATUS,
  availableAllocationActions,
  buildAllocationPermissions,
  buildAllocationSummary,
  buildGroupIndex,
  buildNotReadyItems,
  buildQueueItems,
  buildTableCards,
  buildWarningMessages,
  canOperateTournamentTables,
  describeFailureResult,
  formatClockTime,
  formatElapsed,
  formatWaitingSince,
  groupDetailLink,
  isAssignedTableDeactivationError,
  listFreeTables,
  queuePositionLabel,
  reconcileFailureTarget,
} from './tableAllocation.js'

const busyIn = {
  group_id: 10,
  group_name: 'Grupo A',
  competition_name: 'Primera',
  playing_table: { id: 1, number: 1, display_name: 'Mesa 1' },
}

const overview = () => ({
  tournament_id: 1,
  paused: false,
  paused_at: null,
  tables: [
    {
      id: 1,
      number: 1,
      display_name: 'Mesa 1',
      active: true,
      group: {
        id: 10,
        name: 'Grupo A',
        competition_id: 5,
        competition_name: 'Primera',
        assigned_at: '2026-11-16T12:00:00.000Z',
        check_in_exception: false,
        open_games_count: 3,
        disputable_games_count: 3,
      },
    },
    { id: 2, number: 2, display_name: 'Mesa 2', active: true, group: null },
    { id: 3, number: 3, display_name: 'Central', active: false, group: null },
  ],
  queue: [
    {
      position: 1,
      group_id: 11,
      group_name: 'Grupo B',
      competition_id: 6,
      competition_name: 'Dobles libres',
      queued_at: '2026-11-16T12:05:00.000Z',
      state: 'blocked',
      check_in_exception: false,
      busy_players: [{ player_id: 7, display_name: 'Ana Pérez', busy_in: busyIn }],
    },
    {
      position: 2,
      group_id: 12,
      group_name: 'Grupo C',
      competition_id: 5,
      competition_name: 'Primera',
      queued_at: '2026-11-16T12:06:00.000Z',
      state: 'waiting',
      check_in_exception: true,
      busy_players: [],
    },
  ],
  not_ready: [
    {
      group_id: 13,
      group_name: 'Grupo D',
      competition_id: 5,
      competition_name: 'Primera',
      check_in_exception: false,
      reasons: [{ code: 'pending_check_in', message: 'Faltan participantes por acreditar.' }],
      missing_check_ins: [{ competition_entry_id: 40, display_name: 'Luis Gómez', player_ids: [9] }],
    },
  ],
  warnings: [],
})

describe('renderizado de mesas', () => {
  it('distingue ocupadas, libres y fuera de servicio', () => {
    const cards = buildTableCards(overview())

    assert.deepEqual(
      cards.map(({ id, status, statusLabel }) => ({ id, status, statusLabel })),
      [
        { id: 1, status: TABLE_STATUS.OCCUPIED, statusLabel: 'Ocupada' },
        { id: 2, status: TABLE_STATUS.FREE, statusLabel: 'Libre' },
        { id: 3, status: TABLE_STATUS.INACTIVE, statusLabel: 'Fuera de servicio' },
      ],
    )
    assert.equal(cards[0].group.name, 'Grupo A')
    assert.equal(cards[0].group.competitionName, 'Primera')
    assert.equal(cards[0].group.openGamesCount, 3)
  })

  it('resume la ocupación y la espera', () => {
    assert.deepEqual(buildAllocationSummary(overview()), {
      occupied: 1,
      free: 1,
      inactive: 1,
      waiting: 1,
      blocked: 1,
      notReady: 1,
    })
  })

  it('estado vacío: sin datos ni mesas', () => {
    assert.deepEqual(buildTableCards(null), [])
    assert.deepEqual(buildQueueItems(undefined), [])
    assert.deepEqual(buildNotReadyItems({}), [])
    assert.deepEqual(buildWarningMessages({ warnings: null }), [])
    assert.deepEqual(buildAllocationSummary({ tables: [], queue: [], not_ready: [] }), {
      occupied: 0,
      free: 0,
      inactive: 0,
      waiting: 0,
      blocked: 0,
      notReady: 0,
    })
  })
})

describe('cola de espera y grupos bloqueados', () => {
  it('conserva el orden y explica dónde juegan los jugadores ocupados', () => {
    const [blocked, waiting] = buildQueueItems(overview())

    assert.equal(blocked.position, 1)
    assert.equal(blocked.blocked, true)
    assert.equal(blocked.stateLabel, 'Jugadores ocupados')
    assert.deepEqual(blocked.busyPlayers, [
      { playerId: 7, name: 'Ana Pérez', location: 'Grupo A · Primera · Mesa 1' },
    ])

    assert.equal(waiting.position, 2)
    assert.equal(waiting.blocked, false)
    assert.equal(waiting.stateLabel, 'Esperando mesa')
    assert.equal(waiting.hasException, true)
  })

  it('lista los motivos de los grupos que no pueden recibir mesa', () => {
    assert.deepEqual(buildNotReadyItems(overview()), [
      {
        groupId: 13,
        groupName: 'Grupo D',
        competitionId: 5,
        competitionName: 'Primera',
        hasException: false,
        reasons: ['Faltan participantes por acreditar.'],
        missingCheckIns: ['Luis Gómez'],
      },
    ])
  })

  it('no muestra códigos técnicos en los textos', () => {
    const texts = [
      ...buildTableCards(overview()).map((card) => card.statusLabel),
      ...buildQueueItems(overview()).flatMap((item) => [item.stateLabel, ...item.busyPlayers.map((busy) => busy.location)]),
      ...buildNotReadyItems(overview()).flatMap((item) => item.reasons),
    ].join(' | ')

    assert.doesNotMatch(texts, /FIFO|CompetitionEntry|pending_check_in|not_ready|blocked|waiting|occupied/)
  })
})

describe('advertencias', () => {
  it('nombra los grupos involucrados', () => {
    const data = overview()
    data.warnings = [
      { code: 'player_conflict', player_id: 7, display_name: 'Ana Pérez', group_ids: [10, 12] },
      { code: 'no_disputable_games', group_id: 10, playing_table_id: 1 },
      { code: 'desconocido' },
    ]

    assert.deepEqual(
      buildWarningMessages(data).map((warning) => warning.message),
      [
        'Ana Pérez tiene partidos pendientes en grupos que están jugando a la vez: Grupo A (Primera) y Grupo C (Primera).',
        'Grupo A (Primera) tiene mesa pero ningún partido se puede jugar: faltan participantes por acreditar.',
        'Hay una situación en la asignación de mesas que requiere revisión.',
      ],
    )
  })

  it('el índice de grupos incluye mesas, espera y no listos', () => {
    assert.deepEqual([...buildGroupIndex(overview()).keys()].sort(), [10, 11, 12, 13])
  })
})

describe('permisos', () => {
  const canWith = (...granted) => (permission) => granted.includes(permission)
  const open = { tournamentStatus: 'in_progress' }

  it('groups.manage permite ver y trasladar; tournaments.manage, falla y pausa', () => {
    assert.deepEqual(buildAllocationPermissions(canWith('groups.manage', 'tournaments.manage'), open), {
      canView: true,
      canMoveGroups: true,
      canManageAllocation: true,
    })
    assert.deepEqual(buildAllocationPermissions(canWith('groups.manage'), open), {
      canView: true,
      canMoveGroups: true,
      canManageAllocation: false,
    })
    assert.deepEqual(buildAllocationPermissions(canWith('tournaments.manage'), open), {
      canView: false,
      canMoveGroups: false,
      canManageAllocation: false,
    })
    assert.deepEqual(buildAllocationPermissions(canWith(), open), {
      canView: false,
      canMoveGroups: false,
      canManageAllocation: false,
    })
  })

  it('con el torneo finalizado no hay acciones', () => {
    assert.deepEqual(
      buildAllocationPermissions(canWith('groups.manage', 'tournaments.manage'), { tournamentStatus: 'finished' }),
      { canView: true, canMoveGroups: false, canManageAllocation: false },
    )
  })

  it('mientras se carga el torneo (o si falla) no aparecen acciones', () => {
    assert.deepEqual(buildAllocationPermissions(canWith('groups.manage', 'tournaments.manage')), {
      canView: true,
      canMoveGroups: false,
      canManageAllocation: false,
    })
    assert.equal(canOperateTournamentTables(null), false)
    assert.equal(canOperateTournamentTables(undefined), false)
    assert.equal(canOperateTournamentTables('finished'), false)
    assert.equal(canOperateTournamentTables('draft'), true)
    assert.equal(canOperateTournamentTables('in_progress'), true)
  })
})

describe('traslados y fallas', () => {
  it('ofrece solo mesas activas y libres, sin la mesa actual', () => {
    const { tables } = overview()
    tables.push({ id: 4, number: 4, display_name: 'Mesa 4', active: true, group: null })

    assert.deepEqual(listFreeTables(tables), [
      { id: 2, displayName: 'Mesa 2' },
      { id: 4, displayName: 'Mesa 4' },
    ])
    assert.deepEqual(listFreeTables(tables, { excludeTableId: 2 }), [{ id: 4, displayName: 'Mesa 4' }])
    assert.deepEqual(listFreeTables(null), [])
  })

  it('describe el resultado de una falla', () => {
    assert.equal(describeFailureResult({ tableName: 'Mesa 2' }), 'Mesa 2 quedó fuera de servicio.')
    assert.equal(
      describeFailureResult({ tableName: 'Mesa 1', groupName: 'Grupo A', targetName: 'Mesa 2' }),
      'Mesa 1 quedó fuera de servicio. Grupo A pasó a Mesa 2.',
    )
    assert.equal(
      describeFailureResult({ tableName: 'Mesa 1', groupName: 'Grupo A' }),
      'Mesa 1 quedó fuera de servicio. Grupo A volvió a la espera conservando su turno.',
    )
  })
})

describe('pausa, reanudación y recálculo', () => {
  it('ofrece pausar o reanudar según el estado, y siempre recalcular', () => {
    assert.deepEqual(availableAllocationActions({ paused: false }), ['pause', 'recalculate'])
    assert.deepEqual(availableAllocationActions({ paused: true }), ['resume', 'recalculate'])
  })

  it('cada acción tiene confirmación y mensajes propios', () => {
    for (const key of ['pause', 'resume', 'recalculate']) {
      const action = ALLOCATION_ACTIONS[key]

      assert.equal(action.method, key)
      assert.ok(action.title && action.description && action.confirmLabel)
      assert.ok(action.successMessage && action.errorMessage)
    }
  })
})

describe('formato', () => {
  it('enlaza al detalle del grupo con competencia y nombre', () => {
    assert.equal(
      groupDetailLink({ groupId: 10, competitionId: 5, groupName: 'Grupo A' }),
      '/groups/10?competitionId=5&groupName=Grupo+A',
    )
    assert.equal(groupDetailLink({ groupId: 10 }), '/groups/10')
  })

  it('tiempo de espera legible', () => {
    const now = Date.parse('2026-11-16T13:20:00.000Z')

    assert.equal(formatElapsed('2026-11-16T13:19:40.000Z', now), 'hace un momento')
    assert.equal(formatElapsed('2026-11-16T13:15:00.000Z', now), 'hace 5 min')
    assert.equal(formatElapsed('2026-11-16T12:00:00.000Z', now), 'hace 1 h 20 min')
    assert.equal(formatElapsed('2026-11-16T11:20:00.000Z', now), 'hace 2 h')
    assert.equal(formatElapsed(null, now), null)
  })
})

describe('ajustes de UX', () => {
  it('hora de actualización con segundos', () => {
    assert.match(formatClockTime('2026-11-16T13:05:09.000Z'), /^\d{2}:\d{2}:\d{2}$/)
    assert.equal(formatClockTime(null), null)
    assert.equal(formatClockTime('no es fecha'), null)
  })

  it('«Esperando desde hace…»', () => {
    const now = Date.parse('2026-11-16T13:20:00.000Z')

    assert.equal(formatWaitingSince('2026-11-16T13:15:00.000Z', now), 'Esperando desde hace 5 min')
    assert.equal(formatWaitingSince('2026-11-16T13:19:50.000Z', now), 'Esperando desde hace un momento')
    assert.equal(formatWaitingSince(null, now), null)
  })

  it('número de turno legible para lectores de pantalla', () => {
    assert.equal(queuePositionLabel(1), 'Turno 1')
    assert.equal(queuePositionLabel(12), 'Turno 12')
  })

  it('botones de tarjeta más altos en pantallas chicas', () => {
    assert.match(TABLE_CARD_BUTTON_CLASSES, /(^|\s)min-h-10(\s|$)/)
    assert.match(TABLE_CARD_BUTTON_CLASSES, /(^|\s)text-sm(\s|$)/)
    assert.match(TABLE_CARD_BUTTON_CLASSES, /sm:min-h-0/)
  })

  it('detecta el rechazo por mesa asignada solo al desactivar', () => {
    const assigned = {
      response: {
        status: 422,
        data: { errors: { playing_table: ['No se puede desactivar la mesa porque está asignada a un grupo. Usá “Reportar falla”.'] } },
      },
    }
    const duplicateNumber = {
      response: { status: 422, data: { errors: { number: ['Ya existe una mesa con ese número en el torneo.'] } } },
    }

    assert.equal(isAssignedTableDeactivationError(assigned, { deactivating: true }), true)
    assert.equal(isAssignedTableDeactivationError(assigned, { deactivating: false }), false)
    assert.equal(isAssignedTableDeactivationError(duplicateNumber, { deactivating: true }), false)
    assert.equal(isAssignedTableDeactivationError({ response: { status: 500 } }, { deactivating: true }), false)
    assert.equal(isAssignedTableDeactivationError(new Error('Network Error'), { deactivating: true }), false)
  })

  it('modal de falla: tras refrescar conserva o limpia el destino', () => {
    const free = [{ id: 4, displayName: 'Mesa 4' }]

    assert.deepEqual(reconcileFailureTarget({ freeTables: free, targetTableId: 4, mode: 'move' }), {
      targetTableId: 4,
      mode: 'move',
    })
    assert.deepEqual(reconcileFailureTarget({ freeTables: free, targetTableId: 2, mode: 'move' }), {
      targetTableId: null,
      mode: 'move',
    })
    assert.deepEqual(reconcileFailureTarget({ freeTables: [], targetTableId: 2, mode: 'move' }), {
      targetTableId: null,
      mode: 'queue',
    })
  })
})
