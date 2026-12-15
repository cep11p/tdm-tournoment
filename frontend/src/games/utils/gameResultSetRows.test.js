import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { buildGameResultSetRows } from './gameResultSetRows.js'

describe('buildGameResultSetRows', () => {
  it('reconstruye filas al pasar de tercer puesto mejor de 3 a final mejor de 5', () => {
    const thirdPlaceRows = buildGameResultSetRows({
      id: 6,
      best_of: 3,
      sets_to_win: 2,
      sets: [
        { set_number: 1, player1_score: 11, player2_score: 5 },
        { set_number: 2, player1_score: 11, player2_score: 7 },
      ],
    })

    assert.equal(thirdPlaceRows.length, 3)
    assert.equal(thirdPlaceRows[0].locked, true)
    assert.equal(thirdPlaceRows[0].player1Score, '11')

    const finalRows = buildGameResultSetRows({
      id: 5,
      best_of: 5,
      sets_to_win: 3,
      sets: [],
    })

    assert.equal(finalRows.length, 5)
    assert.deepEqual(
      finalRows.map((row) => [row.player1Score, row.player2Score, row.locked]),
      [
        ['', '', false],
        ['', '', false],
        ['', '', false],
        ['', '', false],
        ['', '', false],
      ],
    )
  })

  it('conserva los sets persistidos del partido nuevo y no arrastra valores anteriores', () => {
    const previousTyped = buildGameResultSetRows({
      id: 6,
      best_of: 3,
      sets_to_win: 2,
      sets: [],
    })
    previousTyped[0].player1Score = '11'
    previousTyped[0].player2Score = '4'

    const nextRows = buildGameResultSetRows({
      id: 5,
      best_of: 5,
      sets_to_win: 3,
      sets: [{ set_number: 1, player1_score: 8, player2_score: 11 }],
    })

    assert.equal(nextRows.length, 5)
    assert.equal(nextRows[0].locked, true)
    assert.equal(nextRows[0].player1Score, '8')
    assert.equal(nextRows[0].player2Score, '11')
    assert.equal(nextRows[1].locked, false)
    assert.equal(nextRows[1].player1Score, '')
    assert.equal(nextRows[1].player2Score, '')
    assert.notEqual(nextRows[0].player1Score, previousTyped[0].player1Score)
  })
})
