import assert from 'node:assert/strict'
import test from 'node:test'

import {
  memberCheckedIn,
  parseIsolationState,
  playerRegistered,
  sameSportingState,
  sportingState,
  tournamentMetadata,
} from './competitionIsolationState.js'

function sample(overrides = {}) {
  return {
    database: 'tdm_e2e',
    tournament: {
      id: 9,
      name: 'S5 Mixto',
      status: 'draft',
      closed_at: null,
    },
    competition: {
      id: 3,
      name: 'Singles S5',
      type: 'singles',
      format: 'knockout_direct',
      status_code: 'knockout_in_progress',
      status_label: 'Eliminatoria en curso',
    },
    entries: [{ id: 1, display_name: 'Carlos Perez', status: 'active', members: [], checked_in_count: 1 }],
    members: [
      {
        id: 11,
        player_id: 1,
        display_name: 'Carlos Perez',
        member_order: 1,
        checked_in: true,
        checked_in_at: '2026-12-12 16:00:00',
        competition_entry_id: 1,
      },
    ],
    groups: [],
    games: [{ id: 4, status: 'finished', winner: 'Carlos Perez', sets_count: 2, sets: [] }],
    origins: [],
    team_ties: [],
    standings: [],
    ...overrides,
  }
}

test('rechaza un estado que no sale de tdm_e2e o al que le faltan colecciones', () => {
  assert.throws(() => parseIsolationState(null))
  assert.throws(() => parseIsolationState({ ...sample(), database: 'tdm' }))
  assert.throws(() => parseIsolationState({ ...sample(), entries: null }))
  assert.equal(parseIsolationState(sample()).competition.name, 'Singles S5')
})

test('el estado deportivo excluye los metadatos administrativos del torneo', () => {
  const sporting = sportingState(sample())

  assert.equal(sporting.tournament, undefined)
  assert.equal(sporting.competition.name, 'Singles S5')
  assert.deepEqual(tournamentMetadata(sample()), sample().tournament)
})

test('la comparación deportiva ignora el estado administrativo y no omite campos deportivos', () => {
  const left = sample()
  const right = sample({
    tournament: { id: 9, name: 'S5 Mixto', status: 'finished', closed_at: '2026-12-12 17:00:00' },
  })

  assert.equal(sameSportingState(left, right), true)

  const changedCheckIn = sample({
    members: [{ ...sample().members[0], checked_in: false, checked_in_at: null }],
  })
  const changedSets = sample({
    games: [{ id: 4, status: 'finished', winner: 'Carlos Perez', sets_count: 3, sets: [] }],
  })
  const changedStandings = sample({
    standings: [{ display_name: 'Carlos Perez', position: 1, position_range_end: 1, source: 'final' }],
  })
  const changedLineup = sample({
    team_ties: [{ entry1: 'Andes', rubbers: [{ slot_order: 1, lineup: { entry1: ['Carlos Perez'], entry2: [] } }] }],
  })

  assert.equal(sameSportingState(left, changedCheckIn), false)
  assert.equal(sameSportingState(left, changedSets), false)
  assert.equal(sameSportingState(left, changedStandings), false)
  assert.equal(sameSportingState(left, changedLineup), false)
})

test('la acreditación y la inscripción se leen por jugador', () => {
  assert.equal(playerRegistered(sample(), 'Carlos Perez'), true)
  assert.equal(playerRegistered(sample(), 'Juan Gomez'), false)
  assert.deepEqual(memberCheckedIn(sample(), 'Carlos Perez'), {
    checked_in: true,
    checked_in_at: '2026-12-12 16:00:00',
  })
  assert.throws(() => memberCheckedIn(sample(), 'Juan Gomez'))
})
