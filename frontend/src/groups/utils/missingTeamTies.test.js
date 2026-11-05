import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { countMissingTeamTies } from './missingTeamTies.js'

const tie = (entry1Id, entry2Id) => ({
  entry1: { competition_entry_id: entry1Id },
  entry2: { competition_entry_id: entry2Id },
})

describe('countMissingTeamTies', () => {
  it('devuelve 0 con el fixture completo', () => {
    assert.equal(countMissingTeamTies([1, 2, 3], [tie(1, 2), tie(1, 3), tie(2, 3)]), 0)
  })

  it('cuenta los enfrentamientos de un equipo incorporado tarde', () => {
    assert.equal(countMissingTeamTies([1, 2, 3, 4], [tie(1, 2), tie(1, 3), tie(2, 3)]), 3)
  })

  it('reconoce los pares en cualquier orden', () => {
    assert.equal(countMissingTeamTies([1, 2], [tie(2, 1)]), 0)
  })

  it('ignora equipos inactivos y enfrentamientos sin rival', () => {
    assert.equal(
      countMissingTeamTies([1, 2], [tie(1, 2), tie(1, 9), { entry1: { competition_entry_id: 1 }, entry2: null }]),
      0,
    )
  })

  it('no requiere enfrentamientos con menos de 2 equipos activos', () => {
    assert.equal(countMissingTeamTies([1], []), 0)
    assert.equal(countMissingTeamTies([], []), 0)
  })
})
