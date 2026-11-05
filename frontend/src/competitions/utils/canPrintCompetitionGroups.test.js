import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { canPrintCompetitionGroups } from './canPrintCompetitionGroups.js'

const groupPlayer = (id, status = 'active') => ({ competition_entry_id: id, status })

const group = (id, groupPlayers = []) => ({ id, group_players: groupPlayers })

const game = (groupId) => ({ id: groupId * 100, group_id: groupId })

describe('canPrintCompetitionGroups', () => {
  it('permite imprimir cuando todos los grupos tienen partidos', () => {
    const groups = [
      group(1, [groupPlayer(1), groupPlayer(2)]),
      group(2, [groupPlayer(3), groupPlayer(4)]),
    ]

    assert.equal(canPrintCompetitionGroups({ groups, games: [game(1), game(2)] }), true)
  })

  it('permite imprimir con un grupo reducido por bajas a un activo y sin partidos', () => {
    const groups = [
      group(1, [groupPlayer(1), groupPlayer(2), groupPlayer(3)]),
      group(2, [groupPlayer(4), groupPlayer(5, 'withdrawn')]),
    ]

    assert.equal(canPrintCompetitionGroups({ groups, games: [game(1)] }), true)
  })

  it('permite imprimir con un grupo sin activos por bajas y sin partidos', () => {
    const groups = [
      group(1, [groupPlayer(1), groupPlayer(2)]),
      group(2, [groupPlayer(3, 'withdrawn'), groupPlayer(4, 'disqualified')]),
    ]

    assert.equal(canPrintCompetitionGroups({ groups, games: [game(1)] }), true)
  })

  it('bloquea si un grupo con 2 o más activos no tiene partidos', () => {
    const groups = [
      group(1, [groupPlayer(1), groupPlayer(2)]),
      group(2, [groupPlayer(3), groupPlayer(4), groupPlayer(5, 'withdrawn')]),
    ]

    assert.equal(canPrintCompetitionGroups({ groups, games: [game(1)] }), false)
  })

  it('bloquea si un grupo tiene menos de 2 integrantes y no tiene partidos', () => {
    const groups = [group(1, [groupPlayer(1), groupPlayer(2)]), group(2, [groupPlayer(3)])]

    assert.equal(canPrintCompetitionGroups({ groups, games: [game(1)] }), false)
  })

  it('bloquea si ningún grupo tiene partidos ni bajas', () => {
    const groups = [group(1, [groupPlayer(1), groupPlayer(2)])]

    assert.equal(canPrintCompetitionGroups({ groups, games: [] }), false)
  })

  it('no aplica a competencias por equipos', () => {
    const groups = [group(1, [groupPlayer(1), groupPlayer(2)])]

    assert.equal(canPrintCompetitionGroups({ groups, games: [game(1)], isTeam: true }), false)
  })

  it('no habilita sin grupos o sin partidos cargados', () => {
    assert.equal(canPrintCompetitionGroups({ groups: [], games: [] }), false)
    assert.equal(canPrintCompetitionGroups({ groups: null, games: [] }), false)
    assert.equal(
      canPrintCompetitionGroups({ groups: [group(1, [groupPlayer(1), groupPlayer(2)])], games: null }),
      false,
    )
  })
})
