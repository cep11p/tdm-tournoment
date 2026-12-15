import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { buildGameResultSetRows } from '../../games/utils/gameResultSetRows.js'
import {
  TEAM_TIE_FINISHED_MESSAGE,
  TEAM_TIE_MISSING_LINEUP_MESSAGE,
  TEAM_TIE_NEXT_GAME_FAILED_MESSAGE,
  TEAM_TIE_NO_MORE_LOADABLE_MESSAGE,
  TEAM_TIE_REFRESH_FAILED_MESSAGE,
  TEAM_TIE_RESULT_SAVED_MESSAGE,
  buildTeamTieResultContext,
  canStartTeamTieResultOpen,
  compareBySlotOrder,
  findNextLoadableTeamTieRubber,
  isLoadableTeamTieRubber,
  isTeamTieResultSessionActive,
  isTournamentRecordingBlocked,
  resolveTournamentRecordingState,
  orderedLineupPlayers,
  resolveTeamTieNextGameFailure,
  resolveTeamTieRefreshFailure,
  resolveTeamTieResultAdvance,
  shouldApplyOpenedTeamTieGame,
  shouldApplyTeamTieLoad,
  teamTieResultContextMatchesGame,
} from './teamTieResultNavigation.js'

const teamTie = (overrides = {}) => ({
  id: 10,
  status: 'in_progress',
  is_bye: false,
  rubbers_total: 5,
  entry1: { display_name: 'Equipo Salta' },
  entry2: { display_name: 'Equipo Jujuy' },
  team_tie_games: [],
  ...overrides,
})

const rubber = (overrides = {}) => ({
  id: 1,
  team_tie_id: 10,
  slot_order: 1,
  modality: 'singles',
  lineup_complete: true,
  entry1: { display_name: 'Equipo Salta' },
  entry2: { display_name: 'Equipo Jujuy' },
  lineup: {
    entry1: [{ player_id: 1, first_name: 'Ana', last_name: 'Paz' }],
    entry2: [{ player_id: 2, first_name: 'Luis', last_name: 'Sol' }],
  },
  game: {
    id: 101,
    status: 'pending',
    is_bye: false,
    best_of: 5,
    sets_to_win: 3,
  },
  ...overrides,
})

const options = { canRecordResults: true, tournamentFinished: false }

describe('isLoadableTeamTieRubber', () => {
  it('acepta pending e in_progress con alineación completa', () => {
    assert.equal(isLoadableTeamTieRubber(rubber(), teamTie(), options), true)
    assert.equal(
      isLoadableTeamTieRubber(rubber({ game: { id: 101, status: 'in_progress' } }), teamTie(), options),
      true,
    )
  })

  it('acepta singles y dobles internos', () => {
    assert.equal(isLoadableTeamTieRubber(rubber({ modality: 'singles' }), teamTie(), options), true)
    assert.equal(isLoadableTeamTieRubber(rubber({ modality: 'doubles' }), teamTie(), options), true)
  })

  it('excluye finished, not_needed, BYE y partidos sin Game', () => {
    assert.equal(
      isLoadableTeamTieRubber(rubber({ game: { id: 101, status: 'finished' } }), teamTie(), options),
      false,
    )
    assert.equal(
      isLoadableTeamTieRubber(rubber({ game: { id: 101, status: 'not_needed' } }), teamTie(), options),
      false,
    )
    assert.equal(
      isLoadableTeamTieRubber(rubber({ game: { id: 101, status: 'pending', is_bye: true } }), teamTie(), options),
      false,
    )
    assert.equal(isLoadableTeamTieRubber(rubber({ game: null }), teamTie(), options), false)
    assert.equal(isLoadableTeamTieRubber(rubber({ game: { status: 'pending' } }), teamTie(), options), false)
  })

  it('excluye alineación incompleta, otro enfrentamiento y usuario sin permiso', () => {
    assert.equal(isLoadableTeamTieRubber(rubber({ lineup_complete: false }), teamTie(), options), false)
    assert.equal(isLoadableTeamTieRubber(rubber({ team_tie_id: 99 }), teamTie(), options), false)
    assert.equal(
      isLoadableTeamTieRubber(rubber(), teamTie(), { canRecordResults: false, tournamentFinished: false }),
      false,
    )
  })

  it('bloquea la carga si el estado del torneo es desconocido o no está abierto', () => {
    assert.equal(isTournamentRecordingBlocked('open'), false)
    assert.equal(isTournamentRecordingBlocked('finished'), true)
    assert.equal(isTournamentRecordingBlocked('unknown'), true)
    assert.equal(
      isLoadableTeamTieRubber(rubber(), teamTie(), {
        canRecordResults: true,
        tournamentFinished: true,
        tournamentStatus: 'unknown',
      }),
      false,
    )
  })

  it('excluye enfrentamiento finalizado, cancelado, BYE o torneo cerrado', () => {
    assert.equal(isLoadableTeamTieRubber(rubber(), teamTie({ status: 'finished' }), options), false)
    assert.equal(isLoadableTeamTieRubber(rubber(), teamTie({ status: 'cancelled' }), options), false)
    assert.equal(isLoadableTeamTieRubber(rubber(), teamTie({ is_bye: true }), options), false)
    assert.equal(
      isLoadableTeamTieRubber(rubber(), teamTie(), { canRecordResults: true, tournamentFinished: true }),
      false,
    )
  })
})

describe('findNextLoadableTeamTieRubber', () => {
  it('elige el siguiente partido cargable', () => {
    const first = rubber({ id: 1, slot_order: 1, game: { id: 101, status: 'finished' } })
    const second = rubber({ id: 2, slot_order: 2, game: { id: 102, status: 'pending' } })
    const third = rubber({ id: 3, slot_order: 3, game: { id: 103, status: 'pending' } })

    assert.equal(findNextLoadableTeamTieRubber([first, second, third], first, teamTie(), options)?.id, 2)
  })

  it('incluye un pendiente anterior', () => {
    const earlier = rubber({ id: 1, slot_order: 1, game: { id: 101, status: 'pending' } })
    const current = rubber({ id: 3, slot_order: 3, game: { id: 103, status: 'finished' } })

    assert.equal(findNextLoadableTeamTieRubber([earlier, current], current, teamTie(), options)?.id, 1)
  })

  it('ordena por slot_order y desempata por id', () => {
    const current = rubber({ id: 9, slot_order: 1, game: { id: 109, status: 'finished' } })
    const laterSameSlot = rubber({ id: 8, slot_order: 2, game: { id: 108, status: 'pending' } })
    const earlierSameSlot = rubber({ id: 4, slot_order: 2, game: { id: 104, status: 'pending' } })
    const nextSlot = rubber({ id: 3, slot_order: 3, game: { id: 103, status: 'pending' } })

    assert.equal(
      findNextLoadableTeamTieRubber(
        [current, nextSlot, laterSameSlot, earlierSameSlot],
        current,
        teamTie(),
        options,
      )?.id,
      4,
    )
  })

  it('no depende del orden del array recibido', () => {
    const current = rubber({ id: 1, slot_order: 1, game: { id: 101, status: 'finished' } })
    const games = [
      rubber({ id: 4, slot_order: 4, game: { id: 104, status: 'pending' } }),
      current,
      rubber({ id: 2, slot_order: 2, game: { id: 102, status: 'pending' } }),
      rubber({ id: 3, slot_order: 3, game: { id: 103, status: 'pending' } }),
    ]

    assert.equal(findNextLoadableTeamTieRubber(games, current, teamTie(), options)?.id, 2)
  })

  it('salta un slot sin alineación y abre el siguiente completo', () => {
    const first = rubber({ id: 1, slot_order: 1, game: { id: 101, status: 'finished' } })
    const second = rubber({
      id: 2,
      slot_order: 2,
      lineup_complete: false,
      game: { id: 102, status: 'pending' },
    })
    const third = rubber({
      id: 3,
      slot_order: 3,
      modality: 'doubles',
      game: { id: 103, status: 'pending' },
    })

    assert.equal(findNextLoadableTeamTieRubber([first, second, third], first, teamTie(), options)?.id, 3)
  })

  it('incluye un partido in_progress', () => {
    const current = rubber({ id: 1, slot_order: 1, game: { id: 101, status: 'finished' } })
    const inProgress = rubber({ id: 2, slot_order: 2, game: { id: 102, status: 'in_progress' } })

    assert.equal(findNextLoadableTeamTieRubber([current, inProgress], current, teamTie(), options)?.id, 2)
  })

  it('excluye finished, not_needed, BYE, sin Game y otros enfrentamientos', () => {
    const current = rubber({ id: 1, slot_order: 1, game: { id: 101, status: 'finished' } })
    const finished = rubber({ id: 2, slot_order: 2, game: { id: 102, status: 'finished' } })
    const unused = rubber({ id: 3, slot_order: 3, game: { id: 103, status: 'not_needed' } })
    const bye = rubber({ id: 4, slot_order: 4, game: { id: 104, status: 'pending', is_bye: true } })
    const missing = rubber({ id: 5, slot_order: 5, game: null })
    const other = rubber({ id: 6, slot_order: 1, team_tie_id: 77, game: { id: 106, status: 'pending' } })
    const next = rubber({ id: 7, slot_order: 6, game: { id: 107, status: 'pending' } })

    assert.equal(
      findNextLoadableTeamTieRubber(
        [current, finished, unused, bye, missing, other, next],
        current,
        teamTie(),
        options,
      )?.id,
      7,
    )
  })

  it('devuelve null si no hay candidatos o el formato tiene un solo partido', () => {
    const only = rubber({ id: 1, slot_order: 1, game: { id: 101, status: 'finished' } })

    assert.equal(findNextLoadableTeamTieRubber([only], only, teamTie({ rubbers_total: 1 }), options), null)
  })

  it('no selecciona si el usuario no tiene permiso', () => {
    const current = rubber({ id: 1, slot_order: 1, game: { id: 101, status: 'finished' } })
    const next = rubber({ id: 2, slot_order: 2, game: { id: 102, status: 'pending' } })

    assert.equal(
      findNextLoadableTeamTieRubber([current, next], current, teamTie(), {
        canRecordResults: false,
        tournamentFinished: false,
      }),
      null,
    )
  })
})

describe('compareBySlotOrder', () => {
  it('ordena de forma determinista', () => {
    const items = [
      rubber({ id: 3, slot_order: 2 }),
      rubber({ id: 1, slot_order: 1 }),
      rubber({ id: 2, slot_order: 2 }),
    ]

    assert.deepEqual(
      items.slice().sort(compareBySlotOrder).map((item) => item.id),
      [1, 2, 3],
    )
  })
})

describe('resolveTeamTieResultAdvance', () => {
  it('permanece en el mismo partido si sigue pendiente o en curso', () => {
    const current = rubber({ id: 1, game: { id: 101, status: 'in_progress', best_of: 5, sets_to_win: 3 } })
    const next = rubber({ id: 2, slot_order: 2, game: { id: 102, status: 'pending' } })
    const result = resolveTeamTieResultAdvance({
      teamTie: teamTie(),
      rubbers: [current, next],
      savedGame: { id: 101, status: 'in_progress', best_of: 5, sets_to_win: 3 },
      savedRubber: current,
      ...options,
    })

    assert.equal(result.stayedOnPartial, true)
    assert.equal(result.advanced, false)
    assert.equal(result.selectedRubber.id, 1)
    assert.equal(result.selectedGame.best_of, 5)
    assert.equal(result.selectedGame.sets_to_win, 3)
    assert.equal(result.statusMessage, TEAM_TIE_RESULT_SAVED_MESSAGE)
  })

  it('avanza al siguiente partido actualizado', () => {
    const current = rubber({ id: 1, slot_order: 1, game: { id: 101, status: 'finished' } })
    const next = rubber({
      id: 2,
      slot_order: 2,
      modality: 'doubles',
      game: { id: 102, status: 'pending', best_of: 3, sets_to_win: 2 },
    })
    const result = resolveTeamTieResultAdvance({
      teamTie: teamTie(),
      rubbers: [current, next],
      savedGame: { id: 101, status: 'finished' },
      savedRubber: current,
      ...options,
    })

    assert.equal(result.advanced, true)
    assert.equal(result.selectedRubber.id, 2)
    assert.equal(result.selectedRubber.modality, 'doubles')
    assert.equal(result.selectedGame, null)
  })

  it('detiene la cadena si el enfrentamiento finalizó', () => {
    const current = rubber({ id: 1, slot_order: 1, game: { id: 101, status: 'finished' } })
    const leftover = rubber({ id: 2, slot_order: 2, game: { id: 102, status: 'in_progress' } })
    const result = resolveTeamTieResultAdvance({
      teamTie: teamTie({ status: 'finished' }),
      rubbers: [current, leftover],
      savedGame: { id: 101, status: 'finished' },
      savedRubber: current,
      ...options,
    })

    assert.equal(result.advanced, false)
    assert.equal(result.selectedRubber.id, 1)
    assert.equal(result.completionMessage, TEAM_TIE_FINISHED_MESSAGE)
    assert.match(result.statusMessage, /Resultado registrado correctamente/)
    assert.match(result.statusMessage, /El enfrentamiento ha finalizado/)
  })

  it('detiene la cadena si el enfrentamiento finalizó con un partido en curso', () => {
    const current = rubber({ id: 2, slot_order: 2, game: { id: 102, status: 'in_progress' } })
    const result = resolveTeamTieResultAdvance({
      teamTie: teamTie({ status: 'finished' }),
      rubbers: [current],
      savedGame: { id: 102, status: 'in_progress' },
      savedRubber: current,
      ...options,
    })

    assert.equal(result.advanced, false)
    assert.equal(result.lockRecording, true)
    assert.equal(result.stayedOnPartial, true)
    assert.equal(result.completionMessage, TEAM_TIE_FINISHED_MESSAGE)
  })

  it('informa alineaciones pendientes cuando no hay otro candidato cargable', () => {
    const current = rubber({ id: 1, slot_order: 1, game: { id: 101, status: 'finished' } })
    const pending = rubber({
      id: 2,
      slot_order: 2,
      lineup_complete: false,
      game: { id: 102, status: 'pending' },
    })
    const result = resolveTeamTieResultAdvance({
      teamTie: teamTie(),
      rubbers: [current, pending],
      savedGame: { id: 101, status: 'finished' },
      savedRubber: current,
      ...options,
    })

    assert.equal(result.advanced, false)
    assert.equal(result.completionMessage, TEAM_TIE_MISSING_LINEUP_MESSAGE)
  })

  it('informa ausencia de candidatos cuando no quedan partidos disponibles', () => {
    const current = rubber({ id: 1, slot_order: 1, game: { id: 101, status: 'finished' } })
    const unused = rubber({ id: 2, slot_order: 2, game: { id: 102, status: 'not_needed' } })
    const result = resolveTeamTieResultAdvance({
      teamTie: teamTie(),
      rubbers: [current, unused],
      savedGame: { id: 101, status: 'finished' },
      savedRubber: current,
      ...options,
    })

    assert.equal(result.completionMessage, TEAM_TIE_NO_MORE_LOADABLE_MESSAGE)
  })

  it('no avanza si el usuario no tiene permiso', () => {
    const current = rubber({ id: 1, slot_order: 1, game: { id: 101, status: 'finished' } })
    const next = rubber({ id: 2, slot_order: 2, game: { id: 102, status: 'pending' } })
    const result = resolveTeamTieResultAdvance({
      teamTie: teamTie(),
      rubbers: [current, next],
      savedGame: { id: 101, status: 'finished' },
      savedRubber: current,
      canRecordResults: false,
      tournamentFinished: false,
    })

    assert.equal(result.advanced, false)
    assert.equal(result.selectedRubber.id, 1)
  })
})

describe('orquestación de recarga, cancelación y contexto', () => {
  it('ante fallo de recarga conserva el partido guardado y no avanza', () => {
    const saved = { id: 101, status: 'finished' }
    const result = resolveTeamTieRefreshFailure(saved)

    assert.equal(result.advanced, false)
    assert.equal(result.selectedGame.id, 101)
    assert.equal(result.errorMessage, TEAM_TIE_REFRESH_FAILED_MESSAGE)
  })

  it('ante fallo al obtener el siguiente partido conserva el guardado', () => {
    const saved = { id: 101, status: 'finished' }
    const result = resolveTeamTieNextGameFailure(saved)

    assert.equal(result.advanced, false)
    assert.equal(result.selectedGame.id, 101)
    assert.equal(result.errorMessage, TEAM_TIE_NEXT_GAME_FAILED_MESSAGE)
  })

  it('la cancelación o el abandono invalidan la sesión de carga', () => {
    assert.equal(isTeamTieResultSessionActive(1, 1, true), true)
    assert.equal(isTeamTieResultSessionActive(1, 2, true), false)
    assert.equal(isTeamTieResultSessionActive(1, 1, false), false)
  })

  it('un cambio de enfrentamiento descarta la carga anterior', () => {
    assert.equal(shouldApplyTeamTieLoad(10, 10, 3, 3), true)
    assert.equal(shouldApplyTeamTieLoad(10, 11, 3, 3), false)
    assert.equal(shouldApplyTeamTieLoad(10, 10, 3, 4), false)
  })

  it('una respuesta tardía de apertura no aplica si el modal se canceló', () => {
    assert.equal(shouldApplyOpenedTeamTieGame(4, 4, false), true)
    assert.equal(shouldApplyOpenedTeamTieGame(4, 5, false), false)
    assert.equal(shouldApplyOpenedTeamTieGame(4, 4, true), false)
  })

  it('bloquea la doble apertura mientras hay una carga en curso', () => {
    assert.equal(canStartTeamTieResultOpen({ opening: false, refreshing: false }), true)
    assert.equal(canStartTeamTieResultOpen({ opening: true, refreshing: false }), false)
    assert.equal(canStartTeamTieResultOpen({ opening: false, refreshing: true }), false)
  })
})

describe('estado del torneo para la carga', () => {
  it('distingue torneo abierto y finalizado', () => {
    assert.deepEqual(
      resolveTournamentRecordingState({
        competitionId: 4,
        tournamentStatus: 'in_progress',
      }),
      { status: 'open', competitionId: 4 },
    )
    assert.deepEqual(
      resolveTournamentRecordingState({
        competitionId: 4,
        tournamentStatus: 'finished',
      }),
      { status: 'finished', competitionId: 4 },
    )
  })

  it('deja el estado desconocido si nunca se pudo verificar', () => {
    assert.deepEqual(
      resolveTournamentRecordingState({
        competitionId: 4,
        fetchFailed: true,
      }),
      { status: 'unknown', competitionId: 4 },
    )
  })

  it('conserva un estado confiable previo de la misma competencia si falla la consulta', () => {
    assert.deepEqual(
      resolveTournamentRecordingState({
        previousStatus: 'open',
        previousCompetitionId: 4,
        competitionId: 4,
        fetchFailed: true,
      }),
      { status: 'open', competitionId: 4 },
    )
    assert.deepEqual(
      resolveTournamentRecordingState({
        previousStatus: 'finished',
        previousCompetitionId: 4,
        competitionId: 4,
        fetchFailed: true,
      }),
      { status: 'finished', competitionId: 4 },
    )
  })

  it('no reutiliza el estado de otra competencia', () => {
    assert.deepEqual(
      resolveTournamentRecordingState({
        previousStatus: 'open',
        previousCompetitionId: 4,
        competitionId: 9,
        fetchFailed: true,
      }),
      { status: 'unknown', competitionId: 9 },
    )
  })
})

describe('presentación del contexto de equipos', () => {
  it('arma el contexto de singles con integrantes', () => {
    const context = buildTeamTieResultContext(rubber(), teamTie({ team_tie_games: [{}, {}, {}, {}, {}] }))

    assert.equal(context.heading, 'Partido 1 de 5 · Singles')
    assert.equal(context.modality, 'Singles')
    assert.equal(context.entry1Name, 'Equipo Salta')
    assert.equal(context.entry2Name, 'Equipo Jujuy')
    assert.deepEqual(context.entry1Players, ['Ana Paz'])
    assert.deepEqual(context.entry2Players, ['Luis Sol'])
    assert.equal(context.bestOf, 5)
    assert.equal(context.setsToWin, 3)
  })

  it('arma el contexto de dobles y respeta player_order', () => {
    const doubles = rubber({
      id: 3,
      slot_order: 3,
      modality: 'doubles',
      lineup: {
        entry1: [
          { player_id: 8, player_order: 2, first_name: 'Bruno', last_name: 'Diaz' },
          { player_id: 7, player_order: 1, first_name: 'Ana', last_name: 'Paz' },
        ],
        entry2: [
          { player_id: 9, player_order: 1, first_name: 'Luis', last_name: 'Sol' },
          { player_id: 10, player_order: 2, first_name: 'Nora', last_name: 'Vega' },
        ],
      },
      game: { id: 103, status: 'pending', best_of: 3, sets_to_win: 2 },
    })
    const context = buildTeamTieResultContext(doubles, teamTie({ rubbers_total: 5, team_tie_games: [] }))

    assert.equal(context.heading, 'Partido 3 de 5 · Dobles')
    assert.deepEqual(context.entry1Players, ['Ana Paz', 'Bruno Diaz'])
    assert.deepEqual(context.entry2Players, ['Luis Sol', 'Nora Vega'])
    assert.equal(context.bestOf, 3)
    assert.equal(context.setsToWin, 2)
  })

  it('reemplaza integrantes y modalidad al pasar de singles a dobles y de nuevo a singles', () => {
    const tie = teamTie({ team_tie_games: [{}, {}, {}, {}, {}] })
    const singles = buildTeamTieResultContext(rubber(), tie)
    const doubles = buildTeamTieResultContext(
      rubber({
        id: 3,
        slot_order: 3,
        modality: 'doubles',
        lineup: {
          entry1: [
            { player_id: 1, first_name: 'Ana', last_name: 'Paz' },
            { player_id: 5, first_name: 'Bruno', last_name: 'Diaz' },
          ],
          entry2: [
            { player_id: 2, first_name: 'Luis', last_name: 'Sol' },
            { player_id: 6, first_name: 'Nora', last_name: 'Vega' },
          ],
        },
        game: { id: 103, status: 'pending', best_of: 3, sets_to_win: 2 },
      }),
      tie,
    )
    const nextSingles = buildTeamTieResultContext(
      rubber({
        id: 4,
        slot_order: 4,
        lineup: {
          entry1: [{ player_id: 8, first_name: 'Mario', last_name: 'Ruiz' }],
          entry2: [{ player_id: 9, first_name: 'Sofia', last_name: 'Luna' }],
        },
        game: { id: 104, status: 'pending', best_of: 5, sets_to_win: 3 },
      }),
      tie,
    )

    assert.equal(singles.heading, 'Partido 1 de 5 · Singles')
    assert.deepEqual(singles.entry1Players, ['Ana Paz'])
    assert.equal(doubles.heading, 'Partido 3 de 5 · Dobles')
    assert.deepEqual(doubles.entry1Players, ['Ana Paz', 'Bruno Diaz'])
    assert.deepEqual(doubles.entry2Players, ['Luis Sol', 'Nora Vega'])
    assert.equal(doubles.entry1Players.includes('Mario Ruiz'), false)
    assert.equal(doubles.bestOf, 3)
    assert.equal(doubles.setsToWin, 2)
    assert.equal(nextSingles.heading, 'Partido 4 de 5 · Singles')
    assert.deepEqual(nextSingles.entry1Players, ['Mario Ruiz'])
    assert.deepEqual(nextSingles.entry2Players, ['Sofia Luna'])
    assert.equal(nextSingles.entry1Players.includes('Bruno Diaz'), false)
    assert.equal(nextSingles.entry2Players.includes('Nora Vega'), false)
    assert.equal(nextSingles.bestOf, 5)
    assert.equal(nextSingles.setsToWin, 3)
    assert.equal(teamTieResultContextMatchesGame(doubles, { id: 103 }), true)
    assert.equal(teamTieResultContextMatchesGame(doubles, { id: 101 }), false)
  })

  it('actualiza el contexto al cambiar de partido y no conserva estado residual', () => {
    const first = buildTeamTieResultContext(rubber(), teamTie({ team_tie_games: [{}, {}, {}, {}, {}] }))
    const second = buildTeamTieResultContext(
      rubber({
        id: 2,
        slot_order: 2,
        lineup: {
          entry1: [{ player_id: 3, first_name: 'Mario', last_name: 'Ruiz' }],
          entry2: [{ player_id: 4, first_name: 'Sofia', last_name: 'Luna' }],
        },
        game: { id: 102, status: 'pending', best_of: 3, sets_to_win: 2 },
      }),
      teamTie({ team_tie_games: [{}, {}, {}, {}, {}] }),
    )

    assert.equal(first.heading, 'Partido 1 de 5 · Singles')
    assert.equal(second.heading, 'Partido 2 de 5 · Singles')
    assert.deepEqual(second.entry1Players, ['Mario Ruiz'])
    assert.notDeepEqual(second.entry1Players, first.entry1Players)
    assert.equal(teamTieResultContextMatchesGame(second, { id: 102 }), true)
    assert.equal(teamTieResultContextMatchesGame(second, { id: 101 }), false)
    assert.equal(buildTeamTieResultContext(null, teamTie()), null)
  })

  it('conserva best_of y sets_to_win al reconstruir las filas', () => {
    const rows = buildGameResultSetRows({
      id: 102,
      best_of: 5,
      sets_to_win: 3,
      sets: [{ set_number: 1, player1_score: 11, player2_score: 7 }],
    })

    assert.equal(rows.length, 5)
    assert.equal(rows[0].locked, true)
    assert.equal(rows[0].player1Score, '11')
    assert.equal(rows[1].locked, false)
  })

  it('ordena jugadores por player_order cuando está presente', () => {
    const ordered = orderedLineupPlayers([
      { player_order: 2, first_name: 'B' },
      { player_order: 1, first_name: 'A' },
    ])

    assert.deepEqual(
      ordered.map((player) => player.first_name),
      ['A', 'B'],
    )
  })
})
