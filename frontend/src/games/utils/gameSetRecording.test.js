import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  TEAM_RUBBER_MISSING_LINEUP_MESSAGE,
  canRecordGameSet,
  teamRubberMissingLineup,
} from './gameSetRecording.js'
import { isLoadableTeamTieRubber } from '../../team-ties/utils/teamTieResultNavigation.js'

const options = { canRecordResults: true }

describe('canRecordGameSet', () => {
  it('oculta la carga de un partido interno sin alineación', () => {
    const game = {
      status: 'pending',
      is_bye: false,
      team_tie_game: { lineup_complete: false },
    }

    assert.equal(teamRubberMissingLineup(game), true)
    assert.equal(canRecordGameSet(game, options), false)
    assert.equal(TEAM_RUBBER_MISSING_LINEUP_MESSAGE, 'Este partido todavía no tiene sus integrantes definidos.')
  })

  it('permite la carga de un partido interno con alineación completa', () => {
    const game = {
      status: 'pending',
      is_bye: false,
      team_tie_game: { lineup_complete: true },
    }

    assert.equal(teamRubberMissingLineup(game), false)
    assert.equal(canRecordGameSet(game, options), true)
    assert.equal(canRecordGameSet({ ...game, status: 'in_progress' }, options), true)
  })

  it('conserva el flujo de singles independiente', () => {
    assert.equal(
      canRecordGameSet({ status: 'pending', is_bye: false }, options),
      true,
    )
    assert.equal(
      canRecordGameSet({ status: 'in_progress', is_bye: false }, options),
      true,
    )
  })

  it('conserva el flujo de dobles independiente', () => {
    assert.equal(
      canRecordGameSet({ status: 'pending', is_bye: false, team_tie_game: null }, options),
      true,
    )
  })

  it('respeta el permiso de registro', () => {
    const game = {
      status: 'pending',
      is_bye: false,
      team_tie_game: { lineup_complete: true },
    }

    assert.equal(canRecordGameSet(game, { canRecordResults: false }), false)
    assert.equal(canRecordGameSet({ status: 'pending', is_bye: false }, { canRecordResults: false }), false)
  })

  it('no ofrece carga en finished, not_needed o BYE', () => {
    assert.equal(canRecordGameSet({ status: 'finished', is_bye: false }, options), false)
    assert.equal(canRecordGameSet({ status: 'not_needed', is_bye: false }, options), false)
    assert.equal(canRecordGameSet({ status: 'pending', is_bye: true }, options), false)
  })

  it('la carga consecutiva de equipos sigue exigiendo alineación completa', () => {
    const rubber = {
      id: 1,
      team_tie_id: 10,
      lineup_complete: false,
      game: { id: 101, status: 'pending', is_bye: false },
    }
    const teamTie = { id: 10, status: 'in_progress', is_bye: false }

    assert.equal(
      isLoadableTeamTieRubber(rubber, teamTie, { canRecordResults: true, tournamentFinished: false }),
      false,
    )
    assert.equal(
      isLoadableTeamTieRubber(
        { ...rubber, lineup_complete: true },
        teamTie,
        { canRecordResults: true, tournamentFinished: false },
      ),
      true,
    )
  })
})
