import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { presentPublicGroupGames } from './publicGroupGames.js'

const ana = { entry_id: 1, display_name: 'Ana García', status: { code: 'active', label: 'Activo' } }
const beto = { entry_id: 2, display_name: 'Beto López', status: { code: 'withdrawn', label: 'Retirado' } }
const pair = {
  entry_id: 8,
  display_name: 'Valentina Fernández del Valle / Martina Alonso de los Ríos',
  status: { code: 'active', label: 'Activo' },
}
const otherPair = {
  entry_id: 9,
  display_name: 'Sofía Benítez / Lucía Castro',
  status: { code: 'disqualified', label: 'Descalificado' },
}

function game(overrides = {}) {
  return {
    id: 1,
    round: 1,
    match: 1,
    entry1_id: 1,
    entry2_id: 2,
    status: { code: 'pending', label: 'Pendiente' },
    winner_entry_id: null,
    best_of: 3,
    sets_to_win: 2,
    sets: [],
    ...overrides,
  }
}

function presented(games, participants = [ana, beto]) {
  return presentPublicGroupGames({
    id: 4,
    name: 'Grupo A',
    participants,
    games,
    standings: {},
  })
}

function onlyGame(games, participants) {
  const view = presented(games, participants)

  assert.equal(view.rounds.length, 1)
  assert.equal(view.rounds[0].games.length, 1)

  return view.rounds[0].games[0]
}

describe('resolución de participantes', () => {
  it('conserva singles, dobles y el orden de los lados', () => {
    const singles = onlyGame([game()])
    const doubles = onlyGame(
      [game({ entry1_id: 8, entry2_id: 9, winner_entry_id: 9, status: { code: 'finished', label: 'Finalizado' } })],
      [pair, otherPair],
    )

    assert.deepEqual(singles.sides.map((side) => side.name), ['Ana García', 'Beto López'])
    assert.equal(singles.sides[0].badge, null)
    assert.deepEqual(singles.sides[1].badge, { code: 'withdrawn', label: 'Retirado' })
    assert.equal(doubles.sides[0].name, pair.display_name)
    assert.equal(doubles.sides[1].name, otherPair.display_name)
    assert.equal(doubles.sides[0].won, false)
    assert.equal(doubles.sides[1].won, true)
    assert.deepEqual(doubles.sides[1].badge, { code: 'disqualified', label: 'Descalificado' })
  })

  it('muestra un guion si falta el lado o la referencia, y no marca un ganador desconocido', () => {
    const missing = onlyGame([
      game({
        entry1_id: 50,
        entry2_id: null,
        status: { code: 'finished', label: 'Finalizado' },
        winner_entry_id: 77,
      }),
    ])

    assert.deepEqual(missing.sides.map((side) => side.name), ['—', '—'])
    assert.equal(missing.sides.some((side) => side.won), false)
    assert.equal(missing.emptySetsLabel, 'Sin sets registrados')
  })
})

describe('agrupación del fixture', () => {
  it('conserva el orden recibido y no completa rondas', () => {
    const view = presented([
      game({ id: 4, round: 2, match: 9 }),
      game({ id: 5, round: 2, match: 1 }),
      game({ id: 1, round: 1, match: 1 }),
      game({ id: 2, round: 1, match: null }),
      game({ id: 3, round: null, match: null }),
    ])

    assert.deepEqual(view.rounds.map((round) => round.label), ['Ronda 2', 'Ronda 1', 'Sin ronda asignada'])
    assert.deepEqual(view.rounds.map((round) => round.games.map((item) => item.id)), [[4, 5], [1, 2], [3]])
    assert.deepEqual(view.rounds[0].games.map((item) => item.matchLabel), ['Partido 9', 'Partido 1'])
    assert.equal(view.rounds[1].games[1].matchLabel, '')
    assert.equal(view.rounds[2].games[0].matchLabel, '')
    assert.equal(view.rounds.some((round) => round.label === 'Ronda 0'), false)
  })

  it('admite una ronda, rondas de distinto tamaño y un array vacío', () => {
    const one = presented([game({ id: 1 }), game({ id: 2, match: 2 })])
    const uneven = presented([
      game({ id: 1, round: 1, match: 1 }),
      game({ id: 2, round: 1, match: 2 }),
      game({ id: 3, round: 2, match: 1 }),
    ])
    const empty = presented([])

    assert.deepEqual(one.rounds.map((round) => round.games.length), [2])
    assert.deepEqual(uneven.rounds.map((round) => [round.label, round.games.length]), [
      ['Ronda 1', 2],
      ['Ronda 2', 1],
    ])
    assert.equal(empty.isEmpty, true)
    assert.deepEqual(empty.rounds, [])
    assert.equal(empty.sharedRules, '')
  })
})

describe('marcadores', () => {
  it('omite el marcador pendiente y el de un partido en juego sin sets', () => {
    const pending = onlyGame([game()])
    const playing = onlyGame([game({ status: { code: 'in_progress', label: 'En juego' } })])

    assert.equal(pending.showScore, false)
    assert.deepEqual(pending.points, [])
    assert.equal(pending.emptySetsLabel, '')
    assert.equal(pending.sides.every((side) => side.setsLabel === '' && side.won === false), true)
    assert.equal(pending.statusLabel, 'Pendiente')
    assert.equal(playing.statusLabel, 'En juego')
    assert.equal(playing.showScore, false)
    assert.equal(playing.emptySetsLabel, '')
  })

  it('cuenta solo sets definidos, conserva la orientación y no completa huecos', () => {
    const playing = onlyGame([
      game({
        status: { code: 'in_progress', label: 'En juego' },
        best_of: 7,
        sets_to_win: 4,
        sets: [
          { number: 1, entry1_score: 18, entry2_score: 16 },
          { number: 2, entry1_score: 11, entry2_score: 11 },
          { number: 3, entry1_score: 21, entry2_score: 19 },
        ],
      }),
    ])
    const finished = onlyGame([
      game({
        status: { code: 'finished', label: 'Finalizado' },
        winner_entry_id: 1,
        best_of: 5,
        sets_to_win: 3,
        sets: [
          { number: 1, entry1_score: 11, entry2_score: 8 },
          { number: 2, entry1_score: 9, entry2_score: 11 },
          { number: 3, entry1_score: 11, entry2_score: 7 },
        ],
      }),
    ])

    assert.equal(playing.showScore, true)
    assert.deepEqual(playing.points, ['18-16', '11-11', '21-19'])
    assert.equal(playing.sides[0].setsLabel, '2')
    assert.equal(playing.sides[1].setsLabel, '0')
    assert.equal(playing.sides.some((side) => side.won), false)
    assert.equal(playing.points.length, 3)
    assert.deepEqual(finished.points, ['11-8', '9-11', '11-7'])
    assert.equal(finished.sides[0].setsLabel, '2')
    assert.equal(finished.sides[1].setsLabel, '1')
    assert.equal(finished.sides[0].won, true)
    assert.equal(finished.sides[1].won, false)
    assert.equal(finished.emptySetsLabel, '')
  })

  it('mantiene un final sin sets y un ganador distinto del marcador', () => {
    const closed = onlyGame([
      game({
        status: { code: 'finished', label: 'Finalizado' },
        winner_entry_id: 2,
        sets: [],
      }),
    ])
    const partial = onlyGame([
      game({
        status: { code: 'finished', label: 'Finalizado' },
        winner_entry_id: 2,
        sets: [{ number: 1, entry1_score: 11, entry2_score: 5 }],
      }),
    ])

    assert.equal(closed.showScore, false)
    assert.equal(closed.emptySetsLabel, 'Sin sets registrados')
    assert.equal(closed.sides[1].won, true)
    assert.equal(closed.sides[0].setsLabel, '')
    assert.equal(partial.points[0], '11-5')
    assert.equal(partial.sides[0].setsLabel, '1')
    assert.equal(partial.sides[1].setsLabel, '0')
    assert.equal(partial.sides[0].won, false)
    assert.equal(partial.sides[1].won, true)
    assert.equal(partial.sides[0].name, 'Ana García')
  })
})

describe('reglas efectivas', () => {
  it('resume una sola vez la configuración común', () => {
    for (const [bestOf, setsToWin, label] of [
      [3, 2, 'Mejor de 3 sets'],
      [5, 3, 'Mejor de 5 sets'],
      [7, 4, 'Mejor de 7 sets'],
    ]) {
      const view = presented([
        game({ id: 1, best_of: bestOf, sets_to_win: setsToWin }),
        game({ id: 2, match: 2, best_of: bestOf, sets_to_win: setsToWin }),
      ])

      assert.equal(view.sharedRules, label)
      assert.equal(view.rounds[0].games.every((item) => item.rulesLabel === ''), true)
    }
  })

  it('no unifica reglas distintas ni snapshots nulos', () => {
    const mixed = presented([
      game({ id: 1, best_of: 3, sets_to_win: 2 }),
      game({ id: 2, match: 2, best_of: 7, sets_to_win: 4 }),
    ])
    const partial = presented([
      game({ id: 1, best_of: 5, sets_to_win: 3 }),
      game({ id: 2, match: 2, best_of: null, sets_to_win: null }),
    ])
    const unknown = presented([game({ best_of: null, sets_to_win: null })])
    const empty = presented([])

    assert.equal(mixed.sharedRules, '')
    assert.deepEqual(mixed.rounds[0].games.map((item) => item.rulesLabel), [
      'Mejor de 3 sets',
      'Mejor de 7 sets',
    ])
    assert.equal(partial.sharedRules, '')
    assert.equal(partial.rounds[0].games[0].rulesLabel, 'Mejor de 5 sets')
    assert.equal(presented([game({ best_of: 5, sets_to_win: 2 })]).sharedRules, 'Mejor de 5 sets · Gana con 2 sets')
    assert.equal(partial.rounds[0].games[1].rulesLabel, '')
    assert.equal(unknown.sharedRules, '')
    assert.equal(unknown.rounds[0].games[0].rulesLabel, '')
    assert.equal(empty.sharedRules, '')
    assert.equal(empty.isEmpty, true)
  })
})
