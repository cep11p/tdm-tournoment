import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  defaultCompetitionSections,
  resolveDefaultOpenSection,
} from './competitionSectionDefaults.js'

describe('competitionSectionDefaults', () => {
  it('abre check-in cuando hay inscriptos y todavía no hay grupos', () => {
    assert.equal(resolveDefaultOpenSection('no_groups', 4), 'check-in')
    assert.deepEqual(
      defaultCompetitionSections({ code: 'no_groups', registered: 4, hasGroupStage: true }),
      { checkIn: true, groups: false, bracket: false },
    )
  })

  it('abre la fase de grupos durante el juego de grupos', () => {
    assert.deepEqual(
      defaultCompetitionSections({
        code: 'group_stage_in_progress',
        registered: 8,
        hasGroupStage: true,
      }),
      { checkIn: false, groups: true, bracket: false },
    )
  })

  it('abre la llave cuando la competencia está lista o en eliminatoria', () => {
    assert.deepEqual(
      defaultCompetitionSections({
        code: 'ready_for_bracket',
        registered: 8,
        hasGroupStage: true,
      }),
      { checkIn: false, groups: false, bracket: true },
    )
  })

  it('abre check-in en eliminación directa si hay acreditaciones pendientes', () => {
    assert.deepEqual(
      defaultCompetitionSections({
        code: 'ready_for_bracket',
        registered: 6,
        hasGroupStage: false,
        pendingCheckInMembers: 2,
      }),
      { checkIn: true, groups: false, bracket: true },
    )
  })

  it('no abre check-in en eliminación directa si no hay pendientes', () => {
    assert.deepEqual(
      defaultCompetitionSections({
        code: 'knockout_in_progress',
        registered: 6,
        hasGroupStage: false,
        pendingCheckInMembers: 0,
      }),
      { checkIn: false, groups: false, bracket: true },
    )
  })

  it('permite secciones independientes según el estado deportivo', () => {
    const groupsPhase = defaultCompetitionSections({
      code: 'group_stage_pending',
      registered: 8,
      hasGroupStage: true,
    })
    const knockoutPhase = defaultCompetitionSections({
      code: 'completed',
      registered: 8,
      hasGroupStage: true,
    })

    assert.equal(groupsPhase.groups, true)
    assert.equal(groupsPhase.bracket, false)
    assert.equal(knockoutPhase.bracket, true)
    assert.equal(knockoutPhase.checkIn, false)
  })
})
