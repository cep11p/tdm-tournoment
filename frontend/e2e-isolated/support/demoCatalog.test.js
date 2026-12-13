import assert from 'node:assert/strict'
import test from 'node:test'

import { uniqueMatch, uniqueScheduledGame } from './demoCatalog.js'

test('exige una coincidencia inequívoca por nombre', () => {
  const items = [
    { id: 1, name: 'Torneo Demo TDM' },
    { id: 2, name: 'Torneo Demo TDM — Finalizado' },
  ]

  assert.equal(uniqueMatch(items, (item) => item.name === 'Torneo Demo TDM', 'el torneo').id, 1)
  assert.throws(() => uniqueMatch(items, (item) => item.name === 'Otro', 'el torneo'))
  assert.throws(() =>
    uniqueMatch(
      [...items, { id: 3, name: 'Torneo Demo TDM' }],
      (item) => item.name === 'Torneo Demo TDM',
      'el torneo',
    ),
  )
})

test('el partido se identifica por ronda y partido, no por el primero de la lista', () => {
  const games = [
    { id: 9, status: 'pending', group_round: 2, group_match: 1 },
    { id: 3, status: 'pending', group_round: 1, group_match: 2 },
    { id: 4, status: 'finished', group_round: 1, group_match: 1 },
  ]

  assert.equal(
    uniqueScheduledGame(games, (game) => game.status === 'pending', 'el partido pendiente').id,
    3,
  )
  assert.throws(() =>
    uniqueScheduledGame(
      [
        { id: 1, status: 'pending', group_round: 1, group_match: 1 },
        { id: 2, status: 'pending', group_round: 1, group_match: 1 },
      ],
      (game) => game.status === 'pending',
      'el partido pendiente',
    ),
  )
})
