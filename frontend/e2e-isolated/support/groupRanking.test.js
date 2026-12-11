import assert from 'node:assert/strict'
import test from 'node:test'

import {
  betterPlayer,
  compareNames,
  isSamePair,
  knockoutPlan,
  originLabel,
  rankGroup,
} from './groupRanking.js'

test('el orden del grupo no depende del orden en que llegan los nombres', () => {
  const names = ['Pedro Ruiz', 'Carlos Perez', 'Marcos Diaz']
  const ranked = rankGroup(names)
  const shuffled = rankGroup(['Marcos Diaz', 'Pedro Ruiz', 'Carlos Perez'])

  assert.deepEqual(ranked, shuffled)
  assert.deepEqual(ranked, {
    first: 'Carlos Perez',
    second: 'Marcos Diaz',
    third: 'Pedro Ruiz',
  })
  assert.equal(betterPlayer('Pedro Ruiz', 'Carlos Perez', ranked), 'Carlos Perez')
  assert.equal(betterPlayer('Marcos Diaz', 'Pedro Ruiz', ranked), 'Marcos Diaz')
})

test('la llave cruza 1.º con 2.º de otro grupo y el origen queda visible', () => {
  const groupA = rankGroup(['Luis Lopez', 'Juan Gomez', 'Carlos Perez'])
  const groupB = rankGroup(['Martin Castro', 'Marcos Diaz', 'Pedro Ruiz'])
  const plan = knockoutPlan(groupA, groupB)

  assert.deepEqual(plan.semifinals[0], {
    winner: 'Carlos Perez',
    loser: 'Martin Castro',
    origins: {
      'Carlos Perez': '1.º · Grupo A',
      'Martin Castro': '2.º · Grupo B',
    },
  })
  assert.deepEqual(plan.semifinals[1], {
    winner: 'Marcos Diaz',
    loser: 'Juan Gomez',
    origins: {
      'Marcos Diaz': '1.º · Grupo B',
      'Juan Gomez': '2.º · Grupo A',
    },
  })
  assert.equal(plan.final.winner, 'Carlos Perez')
  assert.equal(plan.final.loser, 'Marcos Diaz')
  assert.equal(plan.third.winner, 'Juan Gomez')
  assert.equal(plan.third.loser, 'Martin Castro')
  assert.deepEqual(plan.eliminated.sort(compareNames), ['Luis Lopez', 'Pedro Ruiz'])
  assert.equal(originLabel(2, 'Grupo A'), '2.º · Grupo A')
  assert.equal(isSamePair('Juan Gomez', 'Carlos Perez', ['Carlos Perez', 'Juan Gomez']), true)
})
