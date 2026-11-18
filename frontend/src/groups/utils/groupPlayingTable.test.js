import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  buildGroupTableStatusView,
  isStatusForGroup,
  supportsGroupTableAllocation,
} from './groupPlayingTable.js'

const table = { id: 3, number: 3, display_name: 'Mesa 3' }

const status = (overrides = {}) => ({
  group_id: 12,
  state: 'not_ready',
  playing_table: null,
  assigned_at: null,
  queued_at: null,
  queue_position: null,
  tournament_paused: false,
  check_in_exception: null,
  missing_check_ins: [],
  disputable_game_ids: [],
  busy_players: [],
  reasons: [],
  warnings: [],
  ...overrides,
})

describe('alcance', () => {
  it('singles y dobles con fase de grupos; equipos no', () => {
    assert.equal(supportsGroupTableAllocation({ type: 'singles', format: 'groups_knockout' }), true)
    assert.equal(supportsGroupTableAllocation({ type: 'doubles', format: 'groups_knockout' }), true)
    assert.equal(supportsGroupTableAllocation({ type: 'team', format: 'groups_knockout' }), false)
    assert.equal(supportsGroupTableAllocation({ type: 'singles', format: 'knockout_direct' }), false)
    assert.equal(supportsGroupTableAllocation(null), false)
  })
})

describe('estado individual del grupo', () => {
  it('jugando: mesa asignada y traslado disponible', () => {
    const view = buildGroupTableStatusView(
      status({ state: 'playing', playing_table: table, assigned_at: '2026-11-16T12:00:00Z', queue_position: null }),
    )

    assert.equal(view.stateLabel, 'Jugando')
    assert.equal(view.tableName, 'Mesa 3')
    assert.equal(view.canMove, true)
    assert.equal(view.queueLabel, null)
    assert.equal(view.canGrantException, false)
  })

  it('esperando: turno en la espera y aviso de pausa', () => {
    const view = buildGroupTableStatusView(
      status({ state: 'waiting', queue_position: 2, queued_at: '2026-11-16T12:00:00Z', tournament_paused: true }),
    )

    assert.equal(view.stateLabel, 'Esperando mesa')
    assert.equal(view.queuePosition, 2)
    assert.equal(view.queueLabel, 'Turno 2 en la espera')
    assert.match(view.pausedNotice, /en pausa/)
    assert.equal(view.canMove, false)
  })

  it('bloqueado: jugadores ocupados y dónde juegan', () => {
    const view = buildGroupTableStatusView(
      status({
        state: 'blocked',
        queue_position: 1,
        busy_players: [
          {
            player_id: 7,
            display_name: 'Ana Pérez',
            busy_in: { group_id: 10, group_name: 'Grupo A', competition_name: 'Primera', playing_table: { display_name: 'Mesa 1' } },
          },
        ],
      }),
    )

    assert.equal(view.stateLabel, 'Esperando: jugadores ocupados')
    assert.equal(view.tone, 'warning')
    assert.deepEqual(view.busyPlayers, [{ playerId: 7, name: 'Ana Pérez', location: 'Grupo A · Primera · Mesa 1' }])
    assert.equal(view.pausedNotice, null)
  })

  it('sin fixture: muestra el motivo y no ofrece habilitación', () => {
    const view = buildGroupTableStatusView(
      status({ reasons: [{ code: 'fixture_missing', message: 'El grupo no tiene partidos generados.' }] }),
    )

    assert.equal(view.stateLabel, 'Todavía no puede recibir mesa')
    assert.deepEqual(view.reasons, ['El grupo no tiene partidos generados.'])
    assert.equal(view.canGrantException, false)
    assert.equal(view.canRevokeException, false)
  })

  it('advertencias en lenguaje del organizador', () => {
    const view = buildGroupTableStatusView(
      status({
        state: 'playing',
        playing_table: table,
        warnings: [{ code: 'no_disputable_games', group_id: 12, playing_table_id: 3 }],
      }),
    )

    assert.deepEqual(view.warnings, [
      'El grupo tiene mesa pero ningún partido se puede jugar: faltan participantes por acreditar.',
    ])
  })

  it('sin datos no hay vista', () => {
    assert.equal(buildGroupTableStatusView(null), null)
  })
})

describe('respuesta del grupo correcto', () => {
  it('descarta estados de otro grupo', () => {
    assert.equal(isStatusForGroup({ group_id: 12 }, '12'), true)
    assert.equal(isStatusForGroup({ group_id: 12 }, 13), false)
    assert.equal(isStatusForGroup(null, 12), false)
  })
})

describe('habilitación excepcional', () => {
  const pending = { code: 'pending_check_in', message: 'Faltan participantes por acreditar.' }

  it('se ofrece con participantes sin acreditar y sin mesa', () => {
    const view = buildGroupTableStatusView(
      status({
        reasons: [pending],
        missing_check_ins: [{ competition_entry_id: 1, display_name: 'Luis Gómez', player_ids: [9] }],
      }),
    )

    assert.equal(view.canGrantException, true)
    assert.equal(view.canRevokeException, false)
    assert.deepEqual(view.missingCheckIns, ['Luis Gómez'])
  })

  it('activa: se muestra quién la concedió y se puede revocar mientras no tenga mesa', () => {
    const exception = { granted_at: '2026-11-16T12:00:00Z', granted_by: { id: 1, name: 'Organizadora' } }
    const waiting = buildGroupTableStatusView(status({ state: 'waiting', queue_position: 1, check_in_exception: exception }))

    assert.deepEqual(waiting.exception, { grantedAt: '2026-11-16T12:00:00Z', grantedBy: 'Organizadora' })
    assert.equal(waiting.canGrantException, false)
    assert.equal(waiting.canRevokeException, true)

    const playing = buildGroupTableStatusView(status({ state: 'playing', playing_table: table, check_in_exception: exception }))
    assert.equal(playing.canRevokeException, false)
  })
})

describe('eliminación del flujo manual anterior', () => {
  const srcDir = fileURLToPath(new URL('../../', import.meta.url))

  const sourceFiles = (dir) =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)

      if (statSync(path).isDirectory()) {
        return sourceFiles(path)
      }

      return /\.(js|vue)$/.test(name) && !name.endsWith('.test.js') ? [path] : []
    })

  it('ningún archivo usa playing-table-options, la liberación manual ni los llamados', () => {
    const offenders = sourceFiles(srcDir).filter((path) => {
      const source = readFileSync(path, 'utf8')

      return (
        source.includes('playing-table-options') ||
        /httpClient\.delete\(`\/groups\/\$\{groupId\}\/playing-table`/.test(source) ||
        /reservePlayingTable|releasePlayingTable|getPlayingTableOptions|group\.playing_table_reserved/.test(source) ||
        /\/games\/\$\{[^}]+\}\/call/.test(source)
      )
    })

    assert.deepEqual(offenders, [])
  })
})
