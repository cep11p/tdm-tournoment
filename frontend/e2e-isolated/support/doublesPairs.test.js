import assert from 'node:assert/strict'
import test from 'node:test'

import {
  betterPairByName,
  CHAMPION,
  expectedClassification,
  PAIR_NAMES,
  PAIRS,
  pairByName,
  pairDisplayName,
  pairMembersLabel,
  planFromGroups,
  PLAYERS,
  rankGroup,
} from './doublesPairs.js'

test('cada pareja tiene dos integrantes distintos y un nombre visible propio', () => {
  assert.equal(PAIRS.length, 4)
  assert.equal(PLAYERS.length, 8)
  assert.equal(new Set(PLAYERS).size, 8)
  assert.equal(new Set(PAIR_NAMES).size, 4)
  assert.equal(pairDisplayName(PAIRS[0]), 'Carlos Perez / Juan Gomez')
  assert.equal(pairMembersLabel(PAIRS[0]), 'Carlos Perez · Juan Gomez')
  assert.equal(pairByName('Pedro Ruiz / Marcos Diaz').members[1], 'Marcos Diaz')
  assert.throws(() => pairByName('Carlos Perez'))
})

test('el ganador es el nombre de pareja que queda primero, sin importar el lado', () => {
  assert.equal(
    betterPairByName('Pedro Ruiz / Marcos Diaz', 'Carlos Perez / Juan Gomez'),
    'Carlos Perez / Juan Gomez',
  )
  assert.equal(
    betterPairByName('Carlos Perez / Juan Gomez', 'Pedro Ruiz / Marcos Diaz'),
    'Carlos Perez / Juan Gomez',
  )
  assert.throws(() => betterPairByName('Carlos Perez / Juan Gomez', 'Carlos Perez / Juan Gomez'))
})

test('el ranking del grupo no depende del orden en que llegan las parejas', () => {
  const names = ['Pedro Ruiz / Marcos Diaz', 'Carlos Perez / Juan Gomez']
  const ranked = rankGroup(names)
  const shuffled = rankGroup(['Carlos Perez / Juan Gomez', 'Pedro Ruiz / Marcos Diaz'])

  assert.deepEqual(ranked, shuffled)
  assert.deepEqual(ranked, {
    first: 'Carlos Perez / Juan Gomez',
    second: 'Pedro Ruiz / Marcos Diaz',
    names: ['Carlos Perez / Juan Gomez', 'Pedro Ruiz / Marcos Diaz'],
  })
  assert.throws(() => rankGroup(['Carlos Perez / Juan Gomez']))
})

test('el plan no depende del sorteo y el campeón queda estable', () => {
  const observed = planFromGroups(
    ['Luis Lopez / Martin Castro', 'Carlos Perez / Juan Gomez'],
    ['Diego Silva / Nicolas Torres', 'Pedro Ruiz / Marcos Diaz'],
  )
  const swapped = planFromGroups(
    ['Pedro Ruiz / Marcos Diaz', 'Diego Silva / Nicolas Torres'],
    ['Carlos Perez / Juan Gomez', 'Luis Lopez / Martin Castro'],
  )

  assert.equal(observed.groupA.first, 'Carlos Perez / Juan Gomez')
  assert.equal(observed.groupA.second, 'Luis Lopez / Martin Castro')
  assert.equal(observed.groupB.first, 'Diego Silva / Nicolas Torres')
  assert.equal(observed.groupB.second, 'Pedro Ruiz / Marcos Diaz')
  assert.equal(observed.final.winner, CHAMPION)
  assert.equal(observed.final.loser, 'Diego Silva / Nicolas Torres')
  assert.deepEqual(observed.final.origins, {
    'Carlos Perez / Juan Gomez': '1.º · Grupo A',
    'Diego Silva / Nicolas Torres': '1.º · Grupo B',
  })
  assert.deepEqual(observed.eliminated, [
    'Luis Lopez / Martin Castro',
    'Pedro Ruiz / Marcos Diaz',
  ])

  assert.equal(swapped.final.winner, CHAMPION)
  assert.equal(swapped.final.loser, 'Diego Silva / Nicolas Torres')
  assert.deepEqual(swapped.final.origins, {
    'Carlos Perez / Juan Gomez': '1.º · Grupo B',
    'Diego Silva / Nicolas Torres': '1.º · Grupo A',
  })
  assert.deepEqual([...swapped.eliminated].sort(), [...observed.eliminated].sort())
})

test('un cruce distinto cambia subcampeón, no el campeón', () => {
  const plan = planFromGroups(
    ['Carlos Perez / Juan Gomez', 'Diego Silva / Nicolas Torres'],
    ['Luis Lopez / Martin Castro', 'Pedro Ruiz / Marcos Diaz'],
  )

  assert.equal(plan.final.winner, CHAMPION)
  assert.equal(plan.final.loser, 'Luis Lopez / Martin Castro')
  assert.deepEqual(plan.eliminated, [
    'Diego Silva / Nicolas Torres',
    'Pedro Ruiz / Marcos Diaz',
  ])
  assert.deepEqual(expectedClassification(plan), [
    {
      display_name: 'Carlos Perez / Juan Gomez',
      position: 1,
      position_range_end: 1,
      source: 'final',
    },
    {
      display_name: 'Luis Lopez / Martin Castro',
      position: 2,
      position_range_end: 2,
      source: 'final',
    },
    {
      display_name: 'Diego Silva / Nicolas Torres',
      position: 3,
      position_range_end: 4,
      source: 'group_stage',
    },
    {
      display_name: 'Pedro Ruiz / Marcos Diaz',
      position: 3,
      position_range_end: 4,
      source: 'group_stage',
    },
  ])
  assert.equal(expectedClassification(plan).length, 4)
  assert.equal(
    expectedClassification(plan).some((row) => PLAYERS.includes(row.display_name)),
    false,
  )
})

test('rechaza grupos incompletos o con parejas repetidas', () => {
  assert.throws(() =>
    planFromGroups(
      ['Carlos Perez / Juan Gomez', 'Diego Silva / Nicolas Torres'],
      ['Carlos Perez / Juan Gomez', 'Pedro Ruiz / Marcos Diaz'],
    ),
  )
  assert.throws(() => rankGroup(['Carlos Perez / Juan Gomez', 'Carlos Perez / Juan Gomez']))
})
