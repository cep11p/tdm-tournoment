import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  BRACKET_COMPLETE_MESSAGE,
  BRACKET_NO_MORE_LOADABLE_MESSAGE,
  BRACKET_REFRESH_FAILED_MESSAGE,
  BRACKET_RESULT_SAVED_MESSAGE,
  BRACKET_ROUND_COMPLETE_MESSAGE,
  findNextLoadableBracketGame,
  isBracketResultSessionActive,
  isLoadableBracketGame,
  resolveBracketRefreshFailure,
  resolveBracketResultAdvance,
} from './bracketResultNavigation.js'

const context = { bracketId: 10, competitionId: 20 }

const side = (id) => ({ competition_entry_id: id, display_name: `P${id}` })

const game = (overrides = {}) => ({
  id: 1,
  competition_id: 20,
  bracket_id: 10,
  group_id: null,
  bracket_round: 1,
  bracket_match: 1,
  bracket_purpose: 'main',
  round: 'Semifinal',
  status: 'pending',
  is_bye: false,
  side1: side(1),
  side2: side(2),
  ...overrides,
})

const shuffle = (games) => [...games].sort((left, right) => right.id - left.id)

describe('isLoadableBracketGame', () => {
  it('acepta pending e in_progress con ambos lados', () => {
    assert.equal(isLoadableBracketGame(game()), true)
    assert.equal(isLoadableBracketGame(game({ status: 'in_progress' })), true)
  })

  it('acepta lados legacy por jugador', () => {
    assert.equal(
      isLoadableBracketGame(
        game({
          side1: null,
          side2: null,
          player1: { id: 7 },
          player2: { id: 8 },
        }),
      ),
      true,
    )
  })

  it('excluye BYE, finished, not_needed y lados incompletos', () => {
    assert.equal(isLoadableBracketGame(game({ is_bye: true })), false)
    assert.equal(isLoadableBracketGame(game({ status: 'finished' })), false)
    assert.equal(isLoadableBracketGame(game({ status: 'not_needed' })), false)
    assert.equal(isLoadableBracketGame(game({ side2: { competition_entry_id: null } })), false)
    assert.equal(isLoadableBracketGame(game({ isTeamTie: true })), false)
  })
})

describe('findNextLoadableBracketGame', () => {
  it('elige el siguiente pendiente de la misma ronda', () => {
    const first = game({ id: 1, bracket_match: 1, status: 'finished' })
    const second = game({ id: 2, bracket_match: 2 })
    const third = game({ id: 3, bracket_match: 3 })

    assert.equal(findNextLoadableBracketGame([first, second, third], first, context)?.id, 2)
  })

  it('incluye un pendiente anterior de la misma ronda', () => {
    const earlier = game({ id: 1, bracket_match: 1 })
    const current = game({ id: 2, bracket_match: 2, status: 'finished' })

    assert.equal(findNextLoadableBracketGame([earlier, current], current, context)?.id, 1)
  })

  it('ordena de forma determinista por bracket_match y luego id', () => {
    const current = game({ id: 9, bracket_match: 1, status: 'finished' })
    const laterSameMatch = game({ id: 4, bracket_match: 2 })
    const earlierSameMatch = game({ id: 3, bracket_match: 2 })
    const nextMatch = game({ id: 8, bracket_match: 3 })

    assert.equal(
      findNextLoadableBracketGame([current, nextMatch, laterSameMatch, earlierSameMatch], current, context)?.id,
      3,
    )
  })

  it('no depende del orden recibido desde la API', () => {
    const current = game({ id: 1, bracket_match: 1, status: 'finished' })
    const games = shuffle([
      current,
      game({ id: 4, bracket_match: 3 }),
      game({ id: 2, bracket_match: 2 }),
      game({ id: 3, bracket_match: 2 }),
    ])

    assert.equal(findNextLoadableBracketGame(games, current, context)?.id, 2)
  })

  it('incluye un partido in_progress', () => {
    const current = game({ id: 1, bracket_match: 1, status: 'finished' })
    const inProgress = game({ id: 2, bracket_match: 2, status: 'in_progress' })

    assert.equal(findNextLoadableBracketGame([current, inProgress], current, context)?.id, 2)
  })

  it('excluye BYE', () => {
    const current = game({ id: 1, bracket_match: 1, status: 'finished' })
    const bye = game({ id: 2, bracket_match: 2, is_bye: true, side2: null })
    const next = game({ id: 3, bracket_match: 3 })

    assert.equal(findNextLoadableBracketGame([current, bye, next], current, context)?.id, 3)
  })

  it('excluye finished', () => {
    const current = game({ id: 1, bracket_match: 1, status: 'finished' })
    const finished = game({ id: 2, bracket_match: 2, status: 'finished' })
    const next = game({ id: 3, bracket_match: 3 })

    assert.equal(findNextLoadableBracketGame([current, finished, next], current, context)?.id, 3)
  })

  it('excluye not_needed', () => {
    const current = game({ id: 1, bracket_match: 1, status: 'finished' })
    const unused = game({ id: 2, bracket_match: 2, status: 'not_needed' })
    const next = game({ id: 3, bracket_match: 3 })

    assert.equal(findNextLoadableBracketGame([current, unused, next], current, context)?.id, 3)
  })

  it('excluye partidos sin ambos lados', () => {
    const current = game({ id: 1, bracket_match: 1, status: 'finished' })
    const incomplete = game({ id: 2, bracket_match: 2, side2: null })
    const next = game({ id: 3, bracket_match: 3 })

    assert.equal(findNextLoadableBracketGame([current, incomplete, next], current, context)?.id, 3)
  })

  it('excluye el partido recién registrado', () => {
    const current = game({ id: 1, bracket_match: 1, status: 'pending' })

    assert.equal(findNextLoadableBracketGame([current], current, context), null)
  })

  it('excluye otra competencia o llave', () => {
    const current = game({ id: 1, bracket_match: 1, status: 'finished' })
    const otherCompetition = game({ id: 2, bracket_match: 2, competition_id: 99 })
    const otherBracket = game({ id: 3, bracket_match: 3, bracket_id: 88 })
    const next = game({ id: 4, bracket_match: 4 })

    assert.equal(
      findNextLoadableBracketGame([current, otherCompetition, otherBracket, next], current, context)?.id,
      4,
    )
  })

  it('prioriza la ronda actual aunque exista una posterior', () => {
    const current = game({ id: 1, bracket_round: 1, bracket_match: 1, status: 'finished' })
    const sameRound = game({ id: 2, bracket_round: 1, bracket_match: 2 })
    const later = game({ id: 3, bracket_round: 2, bracket_match: 1, round: 'Final' })

    assert.equal(findNextLoadableBracketGame([current, later, sameRound], current, context)?.id, 2)
  })

  it('pasa a una ronda posterior ya existente', () => {
    const current = game({ id: 2, bracket_round: 1, bracket_match: 2, status: 'finished' })
    const finishedSibling = game({ id: 1, bracket_round: 1, bracket_match: 1, status: 'finished' })
    const later = game({ id: 3, bracket_round: 2, bracket_match: 1, round: 'Final' })

    assert.equal(findNextLoadableBracketGame([later, current, finishedSibling], current, context)?.id, 3)
  })

  it('devuelve null si la ronda posterior no existe', () => {
    const current = game({ id: 2, bracket_round: 1, bracket_match: 2, status: 'finished' })
    const finishedSibling = game({ id: 1, bracket_round: 1, bracket_match: 1, status: 'finished' })

    assert.equal(findNextLoadableBracketGame([current, finishedSibling], current, context), null)
  })

  it('no regresa a rondas anteriores', () => {
    const previous = game({ id: 1, bracket_round: 1, bracket_match: 1, status: 'pending' })
    const current = game({ id: 3, bracket_round: 2, bracket_match: 1, round: 'Final', status: 'finished' })

    assert.equal(findNextLoadableBracketGame([previous, current], current, context), null)
  })

  it('desde la final abre el tercer puesto cargable', () => {
    const finalGame = game({
      id: 5,
      bracket_round: 2,
      bracket_match: 1,
      round: 'Final',
      status: 'finished',
    })
    const third = game({
      id: 6,
      bracket_round: null,
      bracket_match: 1,
      bracket_purpose: 'third_place',
      round: null,
    })

    assert.equal(findNextLoadableBracketGame([finalGame, third], finalGame, context)?.id, 6)
  })

  it('ordena los play-in de la misma ronda por bracket_match', () => {
    const current = game({
      id: 1,
      bracket_round: 1,
      bracket_match: 1,
      round: 'Ronda clasificatoria',
      status: 'finished',
    })
    const later = game({
      id: 3,
      bracket_round: 1,
      bracket_match: 3,
      round: 'Ronda clasificatoria',
    })
    const next = game({
      id: 2,
      bracket_round: 1,
      bracket_match: 2,
      round: 'Ronda clasificatoria',
    })

    assert.equal(findNextLoadableBracketGame([later, current, next], current, context)?.id, 2)
  })

  it('desde el tercer puesto abre la final cargable', () => {
    const third = game({
      id: 6,
      bracket_round: null,
      bracket_match: 1,
      bracket_purpose: 'third_place',
      round: null,
      status: 'finished',
    })
    const finalGame = game({
      id: 5,
      bracket_round: 2,
      bracket_match: 1,
      round: 'Final',
    })

    assert.equal(findNextLoadableBracketGame([third, finalGame], third, context)?.id, 5)
  })

  it('si el tercer puesto termina y la final ya no es cargable, detiene la cadena', () => {
    const third = game({
      id: 6,
      bracket_round: null,
      bracket_match: 1,
      bracket_purpose: 'third_place',
      status: 'finished',
    })
    const finalGame = game({
      id: 5,
      bracket_round: 2,
      bracket_match: 1,
      round: 'Final',
      status: 'finished',
    })

    assert.equal(findNextLoadableBracketGame([third, finalGame], third, context), null)
  })

  it('sin tercer puesto, la final terminada no abre otro partido', () => {
    const finalGame = game({
      id: 5,
      bracket_round: 1,
      bracket_match: 1,
      round: 'Final',
      status: 'finished',
    })

    assert.equal(findNextLoadableBracketGame([finalGame], finalGame, context), null)
  })

  it('no trata un último partido de ronda parcial como final', () => {
    const current = game({ id: 1, bracket_round: 1, bracket_match: 1, status: 'finished', round: 'Semifinal' })
    const lastOfRound = game({
      id: 2,
      bracket_round: 1,
      bracket_match: 2,
      round: 'Semifinal',
      status: 'finished',
    })
    const third = game({
      id: 6,
      bracket_round: null,
      bracket_match: 1,
      bracket_purpose: 'third_place',
    })

    assert.equal(findNextLoadableBracketGame([current, lastOfRound, third], current, context), null)
  })

  it('devuelve null si no hay candidatos', () => {
    const current = game({ id: 1, status: 'finished' })

    assert.equal(findNextLoadableBracketGame([current], current, context), null)
  })
})

describe('resolveBracketResultAdvance', () => {
  it('permanece en el mismo partido si sigue pendiente o en curso', () => {
    const current = game({ id: 1, status: 'in_progress' })
    const next = game({ id: 2, bracket_match: 2 })
    const result = resolveBracketResultAdvance({
      games: [current, next],
      savedGame: current,
      ...context,
    })

    assert.equal(result.stayedOnPartial, true)
    assert.equal(result.advanced, false)
    assert.equal(result.selectedGame.id, 1)
    assert.equal(result.statusMessage, BRACKET_RESULT_SAVED_MESSAGE)
  })

  it('al pasar del tercer puesto a la final entrega el formato y los sets del partido nuevo', () => {
    const third = game({
      id: 6,
      bracket_round: null,
      bracket_match: 1,
      bracket_purpose: 'third_place',
      round: 'Tercer puesto',
      status: 'finished',
      best_of: 3,
      sets_to_win: 2,
      sets: [
        { set_number: 1, player1_score: 11, player2_score: 5 },
        { set_number: 2, player1_score: 11, player2_score: 8 },
      ],
    })
    const finalGame = game({
      id: 5,
      bracket_round: 2,
      bracket_match: 1,
      round: 'Final',
      best_of: 5,
      sets_to_win: 3,
      sets: [{ set_number: 1, player1_score: 9, player2_score: 11 }],
    })
    const result = resolveBracketResultAdvance({
      games: [third, finalGame],
      savedGame: third,
      ...context,
    })

    assert.equal(result.advanced, true)
    assert.equal(result.selectedGame.id, 5)
    assert.equal(result.selectedGame.best_of, 5)
    assert.equal(result.selectedGame.sets_to_win, 3)
    assert.deepEqual(result.selectedGame.sets, finalGame.sets)
    assert.notEqual(result.selectedGame.sets, third.sets)
  })

  it('avanza al siguiente partido actualizado de la llave', () => {
    const current = game({ id: 1, status: 'finished' })
    const next = game({ id: 2, bracket_match: 2, best_of: 5, sets_to_win: 3 })
    const result = resolveBracketResultAdvance({
      games: [current, next],
      savedGame: { id: 1, status: 'finished' },
      ...context,
    })

    assert.equal(result.advanced, true)
    assert.equal(result.selectedGame.id, 2)
    assert.equal(result.selectedGame.best_of, 5)
    assert.equal(result.selectedGame.sets_to_win, 3)
  })

  it('no avanza si la cadena no está habilitada', () => {
    const current = game({ id: 1, status: 'finished' })
    const next = game({ id: 2, bracket_match: 2 })
    const result = resolveBracketResultAdvance({
      games: [current, next],
      savedGame: current,
      canAdvance: false,
      ...context,
    })

    assert.equal(result.advanced, false)
    assert.equal(result.selectedGame.id, 1)
  })

  it('informa ronda completa cuando no hay siguiente y falta generar la próxima', () => {
    const first = game({ id: 1, status: 'finished' })
    const second = game({ id: 2, bracket_match: 2, status: 'finished' })
    const result = resolveBracketResultAdvance({
      games: [first, second],
      savedGame: second,
      ...context,
    })

    assert.equal(result.selectedGame.id, 2)
    assert.equal(result.completionMessage, BRACKET_ROUND_COMPLETE_MESSAGE)
    assert.match(result.statusMessage, /Resultado registrado correctamente/)
    assert.match(result.statusMessage, /Todos los partidos de esta ronda están cargados/)
  })

  it('informa llave completa solo si final y tercer puesto terminaron', () => {
    const finalGame = game({
      id: 5,
      bracket_round: 2,
      round: 'Final',
      status: 'finished',
    })
    const third = game({
      id: 6,
      bracket_round: null,
      bracket_purpose: 'third_place',
      status: 'finished',
    })
    const result = resolveBracketResultAdvance({
      games: [finalGame, third],
      savedGame: third,
      ...context,
    })

    assert.equal(result.completionMessage, BRACKET_COMPLETE_MESSAGE)
  })

  it('no declara la llave completa solo porque no hay siguiente candidato', () => {
    const current = game({ id: 2, bracket_match: 2, status: 'finished' })
    const blocked = game({ id: 1, bracket_match: 1, status: 'pending', side2: null })
    const result = resolveBracketResultAdvance({
      games: [current, blocked],
      savedGame: current,
      ...context,
    })

    assert.equal(result.completionMessage, BRACKET_NO_MORE_LOADABLE_MESSAGE)
  })
})

describe('orquestación de recarga y cancelación', () => {
  it('ante fallo de recarga conserva el partido guardado y no avanza', () => {
    const saved = game({ id: 1, status: 'finished' })
    const result = resolveBracketRefreshFailure(saved)

    assert.equal(result.advanced, false)
    assert.equal(result.selectedGame.id, 1)
    assert.equal(result.errorMessage, BRACKET_REFRESH_FAILED_MESSAGE)
  })

  it('la cancelación o el abandono invalidan la sesión de carga', () => {
    assert.equal(isBracketResultSessionActive(1, 1, game()), true)
    assert.equal(isBracketResultSessionActive(1, 2, game()), false)
    assert.equal(isBracketResultSessionActive(1, 1, null), false)
  })
})
