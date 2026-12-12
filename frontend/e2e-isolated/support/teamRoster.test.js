import assert from 'node:assert/strict'
import test from 'node:test'

import {
  betterTeamByName,
  CHAMPION,
  expectedClassification,
  expectedOrigins,
  lineupFor,
  PLAYERS,
  playerOptionLabel,
  planFromGroups,
  rankGroup,
  SLOT_MODALITIES,
  TEAM_NAMES,
  TEAMS,
  teamByName,
} from './teamRoster.js'

test('cada equipo tiene cuatro integrantes distintos y cubre 16 jugadores', () => {
  assert.equal(TEAMS.length, 4)
  assert.equal(PLAYERS.length, 16)
  assert.equal(new Set(PLAYERS).size, 16)
  assert.equal(new Set(TEAM_NAMES).size, 4)
  assert.deepEqual(teamByName('Andes').members, [
    'Carlos Perez',
    'Juan Gomez',
    'Pedro Ruiz',
    'Marcos Diaz',
  ])
  assert.equal(playerOptionLabel('Carlos Perez'), 'Carlos Perez (demo-carlos-perez)')
  assert.throws(() => teamByName('Carlos Perez'))
})

test('el plantel de Copa 5 usa individuales y un dobles con integrantes del equipo', () => {
  assert.deepEqual(SLOT_MODALITIES, {
    1: 'singles',
    2: 'singles',
    3: 'doubles',
    4: 'singles',
    5: 'singles',
  })
  assert.deepEqual(lineupFor('Andes', 1), ['Carlos Perez'])
  assert.deepEqual(lineupFor('Andes', 2), ['Juan Gomez'])
  assert.deepEqual(lineupFor('Andes', 3), ['Carlos Perez', 'Pedro Ruiz'])
  assert.deepEqual(lineupFor('Andes', 4), ['Marcos Diaz'])
  assert.deepEqual(lineupFor('Andes', 5), ['Pedro Ruiz'])
  assert.equal(new Set(lineupFor('Andes', 3)).size, 2)
  assert.throws(() => lineupFor('Andes', 6))
})

test('el ganador es el nombre de equipo que queda primero, sin importar el lado', () => {
  assert.equal(betterTeamByName('Norte', 'Andes'), 'Andes')
  assert.equal(betterTeamByName('Andes', 'Norte'), 'Andes')
  assert.throws(() => betterTeamByName('Andes', 'Andes'))
})

test('el ranking del grupo no depende del orden en que llegan los equipos', () => {
  const ranked = rankGroup(['Norte', 'Andes'])
  const shuffled = rankGroup(['Andes', 'Norte'])

  assert.deepEqual(ranked, shuffled)
  assert.deepEqual(ranked, {
    first: 'Andes',
    second: 'Norte',
    names: ['Andes', 'Norte'],
  })
  assert.throws(() => rankGroup(['Andes']))
})

test('el plan no depende del sorteo y el campeón queda estable', () => {
  const observed = planFromGroups(['Norte', 'Andes'], ['Sur', 'Oeste'])
  const swapped = planFromGroups(['Oeste', 'Sur'], ['Andes', 'Norte'])

  assert.equal(observed.groupA.first, 'Andes')
  assert.equal(observed.groupA.second, 'Norte')
  assert.equal(observed.groupB.first, 'Oeste')
  assert.equal(observed.groupB.second, 'Sur')
  assert.equal(observed.final.winner, CHAMPION)
  assert.equal(observed.final.loser, 'Oeste')
  assert.deepEqual(observed.final.origins, {
    Andes: '1.º · Grupo A',
    Oeste: '1.º · Grupo B',
  })
  assert.deepEqual(observed.eliminated, ['Norte', 'Sur'])
  assert.deepEqual(expectedOrigins(observed), [
    { display_name: 'Andes', group_name: 'Grupo A', group_position: 1 },
    { display_name: 'Oeste', group_name: 'Grupo B', group_position: 1 },
  ])

  assert.equal(swapped.final.winner, CHAMPION)
  assert.equal(swapped.final.loser, 'Oeste')
  assert.deepEqual(swapped.final.origins, {
    Andes: '1.º · Grupo B',
    Oeste: '1.º · Grupo A',
  })
  assert.deepEqual([...swapped.eliminated].sort(), [...observed.eliminated].sort())
})

test('un cruce distinto cambia subcampeón, no el campeón', () => {
  const plan = planFromGroups(['Andes', 'Sur'], ['Norte', 'Oeste'])

  assert.equal(plan.final.winner, CHAMPION)
  assert.equal(plan.final.loser, 'Norte')
  assert.deepEqual(plan.eliminated, ['Sur', 'Oeste'])
  assert.deepEqual(expectedClassification(plan), [
    {
      display_name: 'Andes',
      position: 1,
      position_range_end: 1,
      source: 'final',
    },
    {
      display_name: 'Norte',
      position: 2,
      position_range_end: 2,
      source: 'final',
    },
    {
      display_name: 'Oeste',
      position: 3,
      position_range_end: 4,
      source: 'group_stage',
    },
    {
      display_name: 'Sur',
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

test('rechaza grupos incompletos o con equipos repetidos', () => {
  assert.throws(() => planFromGroups(['Andes', 'Sur'], ['Andes', 'Oeste']))
  assert.throws(() => rankGroup(['Andes', 'Andes']))
})
