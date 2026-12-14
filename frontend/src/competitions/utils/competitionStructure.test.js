import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  canEditCompetition,
  isStructureEditable,
  isTournamentFinished,
} from './competitionStructure.js'

describe('competitionStructure', () => {
  it('no usa el bloqueo estructural como sustituto del cierre del torneo', () => {
    const competition = {
      is_structure_editable: true,
      tournament_status: 'finished',
    }

    assert.equal(isStructureEditable(competition), true)
    assert.equal(isTournamentFinished(competition), true)
    assert.equal(canEditCompetition(competition), false)
  })

  it('permite editar una competencia de un torneo abierto aunque la estructura esté trabada', () => {
    const competition = {
      is_structure_editable: false,
      tournament_status: 'in_progress',
    }

    assert.equal(isTournamentFinished(competition), false)
    assert.equal(canEditCompetition(competition), true)
  })

  it('trata un estado de torneo ausente como torneo abierto', () => {
    assert.equal(isTournamentFinished({}), false)
    assert.equal(canEditCompetition({ tournament_status: 'draft' }), true)
  })
})
