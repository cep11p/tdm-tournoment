import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { publicTournamentLoadError } from './publicTournamentLoad.js'

describe('publicTournamentLoadError', () => {
  it('trata 404 y 401 como torneo no disponible', () => {
    assert.equal(publicTournamentLoadError({ response: { status: 404 } }), 'unavailable')
    assert.equal(publicTournamentLoadError({ response: { status: 401 } }), 'unavailable')
  })

  it('trata la red y otros HTTP como error de conexión', () => {
    assert.equal(publicTournamentLoadError(new Error('network')), 'network')
    assert.equal(publicTournamentLoadError({ response: { status: 500 } }), 'network')
    assert.equal(publicTournamentLoadError({ response: { status: 429 } }), 'network')
  })
})
