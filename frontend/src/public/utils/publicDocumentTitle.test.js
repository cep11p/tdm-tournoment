import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  PUBLIC_BASE_TITLE,
  publicCompetitionTitle,
  publicTournamentTitle,
  publicUnavailableTitle,
} from './publicDocumentTitle.js'

const tournament = { name: 'Copa de verano' }
const competition = { name: 'Singles', type: 'singles', category: 'Cuarta' }

describe('publicTournamentTitle', () => {
  it('usa el nombre del torneo con la marca', () => {
    assert.equal(PUBLIC_BASE_TITLE, 'Torneos TDM')
    assert.equal(publicTournamentTitle({ tournament }), 'Copa de verano | Torneos TDM')
  })

  it('distingue carga, ausencia y error sin inventar nombres', () => {
    assert.equal(publicTournamentTitle({ isLoading: true }), 'Cargando torneo | Torneos TDM')
    assert.equal(publicTournamentTitle({ errorKind: 'unavailable' }), 'Consulta no disponible | Torneos TDM')
    assert.equal(publicTournamentTitle({ errorKind: 'server' }), 'Error de consulta | Torneos TDM')
    assert.equal(publicTournamentTitle({ errorKind: 'network' }), 'Error de consulta | Torneos TDM')
    assert.equal(publicTournamentTitle(), 'Torneos TDM')
  })

  it('conserva el torneo cuando solo falla el listado', () => {
    assert.equal(publicTournamentTitle({ tournament, errorKind: 'malformed' }), 'Copa de verano | Torneos TDM')
  })
})

describe('publicCompetitionTitle', () => {
  it('compone competencia, categoría y torneo', () => {
    assert.equal(
      publicCompetitionTitle({ tournament, competition }),
      'Singles · Cuarta | Copa de verano | Torneos TDM',
    )
    assert.equal(
      publicCompetitionTitle({ tournament, competition: { name: 'Dobles', type: 'doubles' } }),
      'Dobles | Copa de verano | Torneos TDM',
    )
  })

  it('no conserva la competencia anterior mientras carga otra', () => {
    assert.equal(
      publicCompetitionTitle({ tournament, competition: null, isLoading: true }),
      'Cargando competencia | Copa de verano | Torneos TDM',
    )
    assert.equal(publicCompetitionTitle({ isLoading: true }), 'Cargando competencia | Torneos TDM')
  })

  it('distingue competencia no disponible y errores', () => {
    assert.equal(
      publicCompetitionTitle({ tournament, errorKind: 'unavailable_competition' }),
      'Consulta no disponible | Copa de verano | Torneos TDM',
    )
    assert.equal(publicCompetitionTitle({ errorKind: 'unavailable' }), 'Consulta no disponible | Torneos TDM')
    assert.equal(
      publicCompetitionTitle({ tournament, errorKind: 'rate_limit' }),
      'Error de consulta | Copa de verano | Torneos TDM',
    )
  })

  it('titula la dirección pública inexistente', () => {
    assert.equal(publicUnavailableTitle(), 'Consulta no disponible | Torneos TDM')
  })
})
