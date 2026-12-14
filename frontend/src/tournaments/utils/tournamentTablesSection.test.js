import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  defaultTournamentTablesOpen,
  tournamentTablesContext,
  tournamentTablesSummary,
} from './tournamentTablesSection.js'

describe('tournamentTablesSection', () => {
  it('resume cantidad total y mesas activas', () => {
    assert.equal(
      tournamentTablesSummary([
        { active: true },
        { active: true },
        { active: false },
      ]),
      '3 mesas · 2 activas',
    )
    assert.equal(tournamentTablesSummary([{ active: true }]), '1 mesa · 1 activa')
    assert.equal(tournamentTablesSummary([]), '0 mesas · 0 activas')
  })

  it('deja el catálogo desplegado sin mesas o en preparación', () => {
    assert.equal(defaultTournamentTablesOpen({ status: 'draft', tableCount: 0 }), true)
    assert.equal(defaultTournamentTablesOpen({ status: 'in_progress', tableCount: 0 }), true)
    assert.equal(defaultTournamentTablesOpen({ status: 'draft', tableCount: 4 }), true)
  })

  it('pliega el catálogo en curso cuando ya hay mesas', () => {
    assert.equal(defaultTournamentTablesOpen({ status: 'in_progress', tableCount: 4 }), false)
    assert.equal(defaultTournamentTablesOpen({ status: 'finished', tableCount: 4 }), false)
  })

  it('cambia el contexto cuando aparecen mesas o cambia el estado', () => {
    assert.equal(
      tournamentTablesContext({ status: 'draft', tableCount: 0 }),
      'draft:empty',
    )
    assert.equal(
      tournamentTablesContext({ status: 'in_progress', tableCount: 2 }),
      'in_progress:has',
    )
  })
})
