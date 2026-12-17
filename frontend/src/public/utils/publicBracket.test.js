import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { presentPublicBracket, PUBLIC_BRACKET_UNAVAILABLE } from './publicBracket.js'

const ana = { entry_id: 1, display_name: 'Ana García', origin: { group_name: 'Grupo A', position: 1 } }
const beto = { entry_id: 2, display_name: 'Beto López', origin: null }
const pair = {
  entry_id: 8,
  display_name: 'Valentina Fernández del Valle / Martina Alonso de los Ríos',
  origin: { group_name: 'Grupo B', position: 2 },
}

function side(kind, extra = {}) {
  return {
    kind,
    entry_id: null,
    source_slot: null,
    source_role: null,
    ...extra,
  }
}

function match(overrides = {}) {
  return {
    slot: 'main:1:1',
    persistence: 'persisted',
    game_id: 10,
    purpose: 'main',
    match_number: 1,
    is_bye: false,
    status: { code: 'pending', label: 'Pendiente' },
    source_slots: [],
    winner_entry_id: null,
    rules: { source: 'effective', best_of: 5, sets_to_win: 3 },
    sets: [],
    sides: {
      entry1: side('confirmed', { entry_id: 1 }),
      entry2: side('confirmed', { entry_id: 2 }),
    },
    ...overrides,
  }
}

function payload(rounds, extra = {}) {
  return {
    available: true,
    bracket: { size: 8, byes_count: 0, rounds_count: rounds.length },
    participants: [ana, beto, pair],
    rounds,
    third_place: { mode: 'none', match: null },
    ...extra,
  }
}

const quarters = {
  number: 1,
  label: 'Cuartos de final',
  matches: [match({ slot: 'main:1:1', match_number: 1 })],
}
const semis = {
  number: 2,
  label: 'Semifinal',
  matches: [match({
    slot: 'main:2:1',
    match_number: 1,
    persistence: 'projected',
    game_id: null,
    status: null,
    winner_entry_id: null,
    rules: null,
    sets: [{ number: 1, entry1_score: 11, entry2_score: 0 }],
    source_slots: ['main:1:1', 'main:1:2'],
    sides: {
      entry1: side('unknown', { source_slot: 'main:1:1', source_role: 'winner' }),
      entry2: side('projected', { entry_id: 1, source_slot: 'main:1:2', source_role: 'winner' }),
    },
  })],
}
const finalRound = {
  number: 3,
  label: 'Final',
  matches: [match({
    slot: 'main:3:1',
    match_number: 1,
    persistence: 'projected',
    status: null,
    rules: null,
    sides: {
      entry1: side('unknown', { source_slot: 'main:2:1', source_role: 'winner' }),
      entry2: side('unknown', { source_slot: 'main:2:2', source_role: 'winner' }),
    },
  })],
}

describe('presentPublicBracket', () => {
  it('resuelve nombres, procedencia y dobles sin inventar origen', () => {
    const view = presentPublicBracket(payload([quarters]), '1')
    const game = view.matches[0]

    assert.equal(PUBLIC_BRACKET_UNAVAILABLE, 'La llave eliminatoria todavía no está disponible.')
    assert.deepEqual(game.sides.map((item) => item.name), ['Ana García', 'Beto López'])
    assert.equal(game.sides[0].origin, '1.º · Grupo A')
    assert.equal(game.sides[1].origin, '')
    assert.equal(game.statusLabel, 'Pendiente')
    assert.equal(game.projected, false)

    const doubles = presentPublicBracket(payload([{
      number: 1,
      label: 'Final',
      matches: [match({
        sides: {
          entry1: side('confirmed', { entry_id: 8 }),
          entry2: side('confirmed', { entry_id: 50 }),
        },
      })],
    }]), '1')

    assert.equal(doubles.matches[0].sides[0].name, pair.display_name)
    assert.equal(doubles.matches[0].sides[0].origin, '2.º · Grupo B')
    assert.equal(doubles.matches[0].sides[1].name, '—')
    assert.equal(doubles.matches[0].sides[1].origin, '')
    assert.equal(doubles.showSelector, false)
  })

  it('distingue un cruce proyectado y usa la referencia real de la ronda', () => {
    const view = presentPublicBracket(payload([
      quarters,
      semis,
      {
        number: 4,
        label: 'Ronda clasificatoria',
        matches: [],
      },
    ]), '2')
    const game = view.matches[0]

    assert.equal(view.showSelector, true)
    assert.equal(view.roundLabel, 'Semifinal')
    assert.deepEqual(view.rounds.map((round) => round.label), ['Cuartos de final', 'Semifinal', 'Ronda clasificatoria'])
    assert.equal(game.projected, true)
    assert.equal(game.statusLabel, '')
    assert.equal(game.showScore, false)
    assert.deepEqual(game.points, [])
    assert.equal(game.rulesLabel, '')
    assert.equal(game.sides[0].won, false)
    assert.equal(game.sides[0].name, 'Ganador de cuartos de final · Partido 1')
    assert.equal(game.sides[1].name, 'Ana García')
    assert.equal(game.sides[1].origin, '1.º · Grupo A')
    assert.equal(view.thirdPlace, null)

    const qualifier = presentPublicBracket(payload([
      { number: 1, label: 'Ronda clasificatoria', matches: [match()] },
      {
        number: 2,
        label: 'Cuartos de final',
        matches: [match({
          slot: 'main:2:1',
          persistence: 'projected',
          status: null,
          rules: null,
          sides: {
            entry1: side('unknown', { source_slot: 'main:1:1', source_role: 'winner' }),
            entry2: side('unknown', { source_slot: null, source_role: null }),
          },
        })],
      },
    ]), '2')

    assert.equal(qualifier.matches[0].sides[0].name, 'Ganador de ronda clasificatoria · Partido 1')
    assert.equal(qualifier.matches[0].sides[1].name, 'Por definir')
    assert.equal(qualifier.matches[0].sides[0].name.includes('Ana'), false)
  })

  it('muestra un BYE solo con los atributos explícitos y sin marcador', () => {
    const view = presentPublicBracket(payload([{
      number: 1,
      label: 'Semifinal',
      matches: [match({
        is_bye: true,
        status: { code: 'finished', label: 'Finalizado' },
        winner_entry_id: 1,
        rules: { source: 'effective', best_of: 5, sets_to_win: 3 },
        sets: [{ number: 1, entry1_score: 11, entry2_score: 0 }],
        sides: {
          entry1: side('confirmed', { entry_id: 1 }),
          entry2: side('bye'),
        },
      })],
    }]), '1')
    const game = view.matches[0]

    assert.equal(game.bye, true)
    assert.equal(game.sides[1].name, 'Pase directo')
    assert.equal(game.sides[1].bye, true)
    assert.equal(game.sides[0].won, true)
    assert.equal(game.sides[1].won, false)
    assert.equal(game.showScore, false)
    assert.deepEqual(game.points, [])
    assert.equal(game.rulesLabel, '')
    assert.equal(game.emptySetsLabel, '')
    assert.equal(game.statusLabel, 'Finalizado')
  })

  it('conserva ganador, orden y orientación de los sets', () => {
    const view = presentPublicBracket(payload([{
      number: 1,
      label: 'Final',
      matches: [
        match({
          status: { code: 'finished', label: 'Finalizado' },
          winner_entry_id: 2,
          rules: { source: 'effective', best_of: 7, sets_to_win: 4 },
          sets: [
            { number: 1, entry1_score: 11, entry2_score: 9 },
            { number: 2, entry1_score: 8, entry2_score: 11 },
            { number: 3, entry1_score: 11, entry2_score: 11 },
          ],
        }),
        match({
          slot: 'main:1:2',
          match_number: 2,
          status: { code: 'finished', label: 'Finalizado' },
          winner_entry_id: 77,
          sets: [],
          rules: { source: 'effective', best_of: 4, sets_to_win: 2 },
        }),
        match({
          slot: 'main:1:3',
          match_number: 3,
          status: { code: 'in_progress', label: 'En juego' },
          sets: [{ number: 1, entry1_score: 11, entry2_score: 7 }],
        }),
      ],
    }]), '1')
    const [finished, unknownWinner, live] = view.matches

    assert.equal(finished.sides[0].won, false)
    assert.equal(finished.sides[1].won, true)
    assert.deepEqual(finished.sides.map((item) => item.setsLabel), ['1', '1'])
    assert.deepEqual(finished.points, ['11-9', '8-11', '11-11'])
    assert.equal(finished.rulesLabel, 'Mejor de 7 sets')
    assert.equal(finished.emptySetsLabel, '')
    assert.equal(unknownWinner.sides.some((item) => item.won), false)
    assert.equal(unknownWinner.emptySetsLabel, 'Sin sets registrados')
    assert.equal(unknownWinner.rulesLabel, 'Mejor de 4 sets · Gana con 2 sets')
    assert.equal(live.statusLabel, 'En juego')
    assert.deepEqual(live.points, ['11-7'])
    assert.equal(live.sides[0].won, false)
  })

  it('asocia el tercer puesto a la final y no lo agrega como ronda', () => {
    const third = match({
      slot: 'third_place',
      purpose: 'third_place',
      persistence: 'projected',
      status: null,
      rules: null,
      sets: [{ number: 1, entry1_score: 11, entry2_score: 0 }],
      sides: {
        entry1: side('unknown', { source_slot: 'main:2:1', source_role: 'loser' }),
        entry2: side('projected', { entry_id: 8, source_slot: 'main:2:2', source_role: 'loser' }),
      },
    })
    const rounds = [quarters, semis, finalRound]
    const onFinal = presentPublicBracket(payload(rounds, {
      third_place: { mode: 'playoff', match: third },
    }), '3')
    const onSemi = presentPublicBracket(payload(rounds, {
      third_place: { mode: 'playoff', match: third },
    }), '2')
    const shared = presentPublicBracket(payload(rounds, {
      third_place: { mode: 'shared', match: null },
    }), '3')

    assert.equal(onFinal.rounds.some((round) => round.label === 'Tercer puesto'), false)
    assert.equal(onFinal.thirdPlace.projected, true)
    assert.equal(onFinal.thirdPlace.showScore, false)
    assert.equal(onFinal.thirdPlace.sides[0].name, 'Perdedor de semifinal · Partido 1')
    assert.equal(onFinal.thirdPlace.sides[1].name, pair.display_name)
    assert.equal(onFinal.thirdPlace.sides[1].origin, '2.º · Grupo B')
    assert.equal(onSemi.thirdPlace, null)
    assert.equal(shared.thirdPlace, null)
    assert.equal(onFinal.roundLabel, 'Final')
  })
})
