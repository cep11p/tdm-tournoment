import assert from 'node:assert/strict'
import test from 'node:test'

import {
  betterByName,
  expectedClassification,
  planFromSemifinals,
  PLAYERS,
} from './directKnockout.js'

test('el ganador es el nombre que queda primero, sin importar el lado', () => {
  assert.equal(betterByName('Pedro Ruiz', 'Carlos Perez'), 'Carlos Perez')
  assert.equal(betterByName('Carlos Perez', 'Pedro Ruiz'), 'Carlos Perez')
  assert.equal(betterByName('Marcos Diaz', 'Juan Gomez'), 'Juan Gomez')
  assert.throws(() => betterByName('Carlos Perez', 'Carlos Perez'))
})

test('el plan no depende del orden de los cruces ni de los lados', () => {
  const observed = planFromSemifinals([
    ['Marcos Diaz', 'Carlos Perez'],
    ['Pedro Ruiz', 'Juan Gomez'],
  ])
  const reversed = planFromSemifinals([
    ['Juan Gomez', 'Pedro Ruiz'],
    ['Carlos Perez', 'Marcos Diaz'],
  ])

  assert.equal(observed.semifinals[0].winner, 'Carlos Perez')
  assert.equal(observed.semifinals[0].loser, 'Marcos Diaz')
  assert.equal(observed.semifinals[1].winner, 'Juan Gomez')
  assert.equal(observed.semifinals[1].loser, 'Pedro Ruiz')
  assert.equal(observed.final.winner, 'Carlos Perez')
  assert.equal(observed.final.loser, 'Juan Gomez')
  assert.equal(observed.third.winner, 'Marcos Diaz')
  assert.equal(observed.third.loser, 'Pedro Ruiz')

  assert.equal(reversed.final.winner, observed.final.winner)
  assert.equal(reversed.final.loser, observed.final.loser)
  assert.equal(reversed.third.winner, observed.third.winner)
  assert.equal(reversed.third.loser, observed.third.loser)
  assert.equal(observed.final.winner, [...PLAYERS].sort((left, right) => left.localeCompare(right, 'es', { sensitivity: 'base' }))[0])
})

test('un cruce distinto cambia subcampeón, 3.º y 4.º, no el campeón', () => {
  const plan = planFromSemifinals([
    ['Carlos Perez', 'Juan Gomez'],
    ['Marcos Diaz', 'Pedro Ruiz'],
  ])

  assert.equal(plan.final.winner, 'Carlos Perez')
  assert.equal(plan.final.loser, 'Marcos Diaz')
  assert.equal(plan.third.winner, 'Juan Gomez')
  assert.equal(plan.third.loser, 'Pedro Ruiz')
  assert.deepEqual(expectedClassification(plan), [
    { display_name: 'Carlos Perez', position: 1, position_range_end: 1, source: 'final' },
    { display_name: 'Marcos Diaz', position: 2, position_range_end: 2, source: 'final' },
    { display_name: 'Juan Gomez', position: 3, position_range_end: 3, source: 'third_place_playoff' },
    { display_name: 'Pedro Ruiz', position: 4, position_range_end: 4, source: 'third_place_playoff' },
  ])
})

test('rechaza semifinales incompletas o con jugadores repetidos', () => {
  assert.throws(() => planFromSemifinals([['Carlos Perez', 'Juan Gomez']]))
  assert.throws(() =>
    planFromSemifinals([
      ['Carlos Perez', 'Juan Gomez'],
      ['Carlos Perez', 'Pedro Ruiz'],
    ]),
  )
})
