import assert from 'node:assert/strict'
import test from 'node:test'

import {
  scoresForSides,
  setTally,
  SPLIT_DECIDER,
  SPLIT_OPENING,
  STRAIGHT_SETS,
} from './recordSet.js'

test('el marcador sale del nombre del lado, no de la columna', () => {
  assert.deepEqual(scoresForSides('Ana', 'Beto', { winner: 'Beto', winnerPoints: 11, loserPoints: 5 }), {
    left: 5,
    right: 11,
  })
  assert.deepEqual(scoresForSides('Ana', 'Beto', { winner: 'Ana', winnerPoints: 11, loserPoints: 5 }), {
    left: 11,
    right: 5,
  })
  assert.throws(() => scoresForSides('Ana', 'Beto', { winner: 'Ciro', winnerPoints: 11, loserPoints: 5 }))
})

test('2-0 cierra en dos sets y 2-1 pasa por 1-1', () => {
  assert.deepEqual(setTally(STRAIGHT_SETS), { winner: 2, loser: 0 })
  assert.deepEqual(setTally(SPLIT_OPENING), { winner: 1, loser: 1 })
  assert.deepEqual(setTally([...SPLIT_OPENING, ...SPLIT_DECIDER]), { winner: 2, loser: 1 })
})
