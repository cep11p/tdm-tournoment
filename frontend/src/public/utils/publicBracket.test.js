import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { presentPublicBracket, presentPublicBracketTree, PUBLIC_BRACKET_UNAVAILABLE } from './publicBracket.js'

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
    assert.equal(game.sides[0].name, 'Ganador de cuartos de final')
    assert.equal(game.sides[0].reference, 'Partido 1')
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

    assert.equal(qualifier.matches[0].sides[0].name, 'Ganador de ronda clasificatoria')
    assert.equal(qualifier.matches[0].sides[0].reference, 'Partido 1')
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
    assert.equal(game.note, '')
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
    assert.equal(onFinal.thirdPlace.sides[0].name, 'Perdedor de semifinal')
    assert.equal(onFinal.thirdPlace.sides[0].reference, 'Partido 1')
    assert.equal(onFinal.thirdPlace.sides[1].name, pair.display_name)
    assert.equal(onFinal.thirdPlace.sides[1].origin, '2.º · Grupo B')
    assert.equal(onSemi.thirdPlace, null)
    assert.equal(shared.thirdPlace, null)
    assert.equal(onFinal.roundLabel, 'Final')
    assert.equal(onFinal.thirdMeta, '1 cruce por definir')
    assert.equal(onFinal.roundMeta, '1 cruce por definir')
  })
})

describe('presentación de la ronda', () => {
  it('compacta etiquetas conocidas y conserva las desconocidas', () => {
    const view = presentPublicBracket(payload([
      { number: 1, label: '16avos de final', matches: [] },
      { number: 2, label: '8vos de final', matches: [] },
      { number: 3, label: 'Cuartos de final', matches: [] },
      { number: 4, label: 'Semifinal', matches: [] },
      { number: 5, label: 'Final', matches: [] },
      { number: 6, label: 'Ronda clasificatoria', matches: [] },
      { number: 7, label: 'Ronda especial', matches: [] },
    ]), '7')

    assert.deepEqual(view.rounds.map((round) => round.label), [
      '16avos de final',
      '8vos de final',
      'Cuartos de final',
      'Semifinal',
      'Final',
      'Ronda clasificatoria',
      'Ronda especial',
    ])
    assert.deepEqual(view.rounds.map((round) => round.compactLabel), [
      'Dieciseisavos',
      'Octavos',
      'Cuartos',
      'Semis',
      'Final',
      'Clasificatoria',
      'Ronda especial',
    ])
    assert.equal(view.roundLabel, 'Ronda especial')
    assert.equal(view.rounds[6].selected, true)
  })

  it('resume la regla común de los partidos reales y deja afuera BYE y cruces', () => {
    const view = presentPublicBracket(payload([{
      number: 1,
      label: '8vos de final',
      matches: [
        match({ slot: 'main:1:1', match_number: 1, status: { code: 'finished', label: 'Finalizado' } }),
        match({ slot: 'main:1:2', match_number: 2, status: { code: 'pending', label: 'Pendiente' } }),
        match({
          slot: 'main:1:3',
          match_number: 3,
          is_bye: true,
          status: { code: 'finished', label: 'Finalizado' },
          winner_entry_id: 1,
          rules: { source: 'effective', best_of: 5, sets_to_win: 3 },
          sets: [{ number: 1, entry1_score: 11, entry2_score: 0 }],
          sides: {
            entry1: side('confirmed', { entry_id: 1 }),
            entry2: side('bye'),
          },
        }),
        match({
          slot: 'main:1:4',
          match_number: 4,
          persistence: 'projected',
          status: null,
          rules: { source: 'effective', best_of: 3, sets_to_win: 2 },
          sets: [{ number: 1, entry1_score: 11, entry2_score: 0 }],
        }),
      ],
    }, {
      number: 2,
      label: 'Cuartos de final',
      matches: [],
    }]), '1')

    assert.equal(view.roundMeta, '2 partidos · 1 pase directo · 1 cruce por definir · 1 finalizado · Mejor de 5 sets')
    assert.equal(view.matches.every((item) => item.rulesLabel === ''), true)
    assert.equal(view.matches[2].note, 'Avanza a la siguiente ronda')
    assert.equal(view.matches[2].showScore, false)
    assert.deepEqual(view.matches[2].points, [])
    assert.equal(view.matches[3].marker, 'Por definir')
    assert.equal(view.matches[3].tone, 'dashed')
    assert.equal(view.matches[3].showScore, false)
    assert.equal(view.matches[3].statusLabel, '')
  })

  it('no inventa una regla común si faltan o difieren', () => {
    const mixed = presentPublicBracket(payload([{
      number: 1,
      label: 'Final',
      matches: [
        match({ rules: { source: 'effective', best_of: 7, sets_to_win: 4 } }),
        match({
          slot: 'main:1:2',
          match_number: 2,
          rules: { source: 'effective', best_of: 5, sets_to_win: 3 },
        }),
      ],
    }]), '1')
    const missing = presentPublicBracket(payload([{
      number: 1,
      label: 'Final',
      matches: [
        match({ rules: { source: 'effective', best_of: 5, sets_to_win: 3 } }),
        match({ slot: 'main:1:2', match_number: 2, rules: null }),
      ],
    }]), '1')
    const foreign = presentPublicBracket(payload([{
      number: 1,
      label: 'Final',
      matches: [
        match({ rules: { source: 'competition', best_of: 5, sets_to_win: 3 } }),
        match({
          slot: 'main:1:2',
          match_number: 2,
          rules: { source: 'competition', best_of: 5, sets_to_win: 3 },
        }),
      ],
    }]), '1')
    const onlyBye = presentPublicBracket(payload([{
      number: 1,
      label: 'Semifinal',
      matches: [match({
        is_bye: true,
        rules: null,
        sides: {
          entry1: side('confirmed', { entry_id: 1 }),
          entry2: side('bye'),
        },
      })],
    }]), '1')

    assert.equal(mixed.roundMeta, '2 partidos')
    assert.deepEqual(mixed.matches.map((item) => item.rulesLabel), ['Mejor de 7 sets', 'Mejor de 5 sets'])
    assert.equal(missing.roundMeta, '2 partidos')
    assert.equal(missing.matches[0].rulesLabel, 'Mejor de 5 sets')
    assert.equal(missing.matches[1].rulesLabel, '')
    assert.equal(foreign.roundMeta, '2 partidos')
    assert.equal(foreign.matches[0].rulesLabel, 'Mejor de 5 sets')
    assert.equal(onlyBye.roundMeta, '1 pase directo')
    assert.equal(onlyBye.matches[0].note, '')
    assert.equal(onlyBye.matches[0].rulesLabel, '')
  })

  it('separa la leyenda de la final y la del tercer puesto', () => {
    const finalMatch = match({
      slot: 'main:2:1',
      status: { code: 'finished', label: 'Finalizado' },
      winner_entry_id: 1,
      rules: { source: 'effective', best_of: 7, sets_to_win: 4 },
      sets: [
        { number: 1, entry1_score: 11, entry2_score: 8 },
        { number: 2, entry1_score: 9, entry2_score: 11 },
        { number: 3, entry1_score: 11, entry2_score: 7 },
        { number: 4, entry1_score: 11, entry2_score: 5 },
      ],
    })
    const third = match({
      slot: 'third_place',
      purpose: 'third_place',
      rules: { source: 'effective', best_of: 5, sets_to_win: 3 },
      status: { code: 'pending', label: 'Pendiente' },
    })
    const view = presentPublicBracket(payload([
      { number: 1, label: 'Semifinal', matches: [match()] },
      { number: 2, label: 'Final', matches: [finalMatch] },
    ], {
      third_place: { mode: 'playoff', match: third },
    }), '2')

    assert.equal(view.roundMeta, '1 partido · Mejor de 7 sets')
    assert.equal(view.thirdMeta, '1 partido · Mejor de 5 sets')
    assert.equal(view.matches[0].rulesLabel, '')
    assert.equal(view.thirdPlace.rulesLabel, '')
    assert.deepEqual(view.matches[0].points, ['11-8', '9-11', '11-7', '11-5'])
    assert.equal(view.thirdPlace.note, '')
  })

  it('muestra un participante conocido junto a la referencia del otro lado', () => {
    const view = presentPublicBracket(payload([
      quarters,
      semis,
    ]), '2')
    const game = view.matches[0]

    assert.equal(game.marker, 'Por definir')
    assert.equal(game.tone, 'dashed')
    assert.equal(game.sides[0].name, 'Ganador de cuartos de final')
    assert.equal(game.sides[0].reference, 'Partido 1')
    assert.equal(game.sides[0].origin, '')
    assert.equal(game.sides[1].name, 'Ana García')
    assert.equal(game.sides[1].origin, '1.º · Grupo A')
    assert.equal(game.sides[1].reference, '')
    assert.equal(game.sides[1].name.includes('Ganador'), false)
    assert.equal(view.roundMeta, '1 cruce por definir')
  })
})

describe('presentPublicBracketTree', () => {
  it('arma la llave completa sin puntos por set y deja el tercer puesto aparte', () => {
    const finished = match({
      slot: 'main:1:1',
      match_number: 1,
      status: { code: 'finished', label: 'Finalizado' },
      winner_entry_id: 1,
      sets: [
        { number: 1, entry1_score: 11, entry2_score: 8 },
        { number: 2, entry1_score: 11, entry2_score: 6 },
      ],
    })
    const bye = match({
      slot: 'main:1:2',
      match_number: 2,
      is_bye: true,
      rules: null,
      sides: {
        entry1: side('confirmed', { entry_id: 8 }),
        entry2: side('bye'),
      },
    })
    const finalMatch = match({
      slot: 'main:2:1',
      match_number: 1,
      persistence: 'projected',
      status: null,
      rules: null,
      source_slots: ['main:1:1', 'main:1:2'],
      sides: {
        entry1: side('unknown', { source_slot: 'main:1:1', source_role: 'winner' }),
        entry2: side('projected', { entry_id: 8, source_slot: 'main:1:2', source_role: 'winner' }),
      },
    })
    const third = match({
      slot: 'third_place',
      purpose: 'third_place',
      persistence: 'projected',
      status: null,
      rules: null,
      source_slots: ['main:1:1', 'main:1:2'],
      sides: {
        entry1: side('unknown', { source_slot: 'main:1:1', source_role: 'loser' }),
        entry2: side('unknown', { source_slot: 'main:1:2', source_role: 'loser' }),
      },
    })
    const tree = presentPublicBracketTree(payload([
      { number: 1, label: 'Semifinal', matches: [finished, bye] },
      { number: 2, label: 'Final', matches: [finalMatch] },
    ], {
      third_place: { mode: 'playoff', match: third },
    }))
    const shared = presentPublicBracketTree(payload([
      { number: 1, label: 'Final', matches: [finished] },
    ], {
      third_place: { mode: 'shared', match: null },
    }))
    const first = tree.columns[0].matches[0].game
    const direct = tree.columns[0].matches[1].game

    assert.deepEqual(tree.columns.map((column) => column.compactLabel), ['Semis', 'Final'])
    assert.equal(tree.columns.some((column) => column.matches.some((item) => item.game.key === 'third_place')), false)
    assert.equal(first.sides[0].won, true)
    assert.deepEqual(first.sides.map((item) => item.setsLabel), ['2', '0'])
    assert.deepEqual(first.points, [])
    assert.equal(first.rulesLabel, '')
    assert.equal(first.emptySetsLabel, '')
    assert.equal(direct.bye, true)
    assert.equal(direct.marker, 'Pase directo')
    assert.equal(direct.statusLabel, '')
    assert.equal(direct.showScore, false)
    assert.equal(direct.sides.length, 1)
    assert.equal(direct.sides[0].name, pair.display_name)
    assert.equal(direct.sides[0].fullName, pair.display_name)
    assert.equal(direct.sides[0].won, false)
    assert.equal(direct.sides[0].origin, '2.º · Grupo B')
    assert.equal(direct.note, 'Avanza a la siguiente ronda')
    assert.equal(tree.columns[0].matches[1].linked, true)

    const final = tree.columns[1].matches[0].game

    assert.equal(final.marker, 'Por definir')
    assert.equal(final.tone, 'dashed')
    assert.equal(final.sides[0].name, 'Ganador de semis · P1')
    assert.equal(final.sides[0].fullName, 'Ganador de semifinal, partido 1')
    assert.equal(final.sides[0].reference, '')
    assert.equal(final.sides[1].name, pair.display_name)
    assert.equal(tree.lastRound, '2')
    assert.equal(tree.thirdPlace.key, 'third_place')
    assert.equal(tree.thirdPlace.sides[0].name, 'Perdedor de semis · P1')
    assert.equal(tree.thirdPlace.sides[1].fullName, 'Perdedor de semifinal, partido 2')
    assert.equal(tree.thirdPlace.points.length, 0)
    assert.equal(tree.slot, '7rem')
    assert.equal(shared.thirdPlace, null)
    assert.equal(shared.columns[0].matches[0].linked, false)
    assert.equal(shared.slot, '6rem')
  })

  it('usa una altura base compacta cuando los nombres son cortos y no hay procedencia', () => {
    const plain = (number) => match({
      slot: `main:1:${number}`,
      match_number: number,
      sides: {
        entry1: side('confirmed', { entry_id: 2 }),
        entry2: side('confirmed', { entry_id: 2 }),
      },
    })
    const next = match({
      slot: 'main:2:1',
      persistence: 'projected',
      status: null,
      source_slots: ['main:1:1', 'main:1:2'],
      sides: {
        entry1: side('unknown', { source_slot: 'main:1:1', source_role: 'winner' }),
        entry2: side('unknown', { source_slot: 'main:1:2', source_role: 'winner' }),
      },
    })
    const tree = presentPublicBracketTree(payload([
      { number: 1, label: 'Cuartos de final', matches: [plain(1), plain(2)] },
      { number: 2, label: 'Semifinal', matches: [next] },
    ]))

    assert.equal(tree.slot, '5rem')
    assert.equal(tree.columns[1].matches[0].game.sides[1].name, 'Ganador de cuartos · P2')
    assert.equal(tree.columns[1].matches[0].game.sides[1].fullName, 'Ganador de cuartos de final, partido 2')
  })
})
