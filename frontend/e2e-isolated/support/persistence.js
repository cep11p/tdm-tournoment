import { readCompetitionIsolationState, sameSportingState, sportingState } from './competitionIsolationState.js'
import { readCompetitionStructure } from './competitionStructure.js'
import { readFinalStandings } from './finalStandings.js'
import { listTournaments } from './reset.js'
import { readTeamCompetitionState, sportingState as teamSportingState } from './teamCompetitionState.js'
import { apiRequest, collectionData } from './apiSession.js'

/**
 * Lectores existentes y el alcance que cubren para operaciones rechazadas:
 * - listTournaments: altas de torneo.
 * - competitionIsolationState: inscripciones, acreditaciones, grupos, sets, alineaciones y clasificación.
 * - competitionStructure: conteos de grupos, partidos de grupo y llave.
 * - teamCompetitionState: enfrentamientos y alineaciones de equipos.
 * - finalStandings: clasificación final.
 *
 * GET adicionales, porque esos lectores no cubren el recurso:
 * - torneo: nombre, sede, fechas y estado.
 * - jugadores: altas y cambios del padrón.
 * - rankings: altas y reglas.
 * - sistemas de rating: requieren sesión de admin.
 * - mesas del torneo.
 *
 * La sincronización del usuario local al autenticarse no forma parte de estos snapshots.
 * No se excluyen created_at ni updated_at: un rechazo no debe modificarlos.
 */

const VOLATILE_AUTH_FIELDS = new Set([])

export function comparableSnapshot(value) {
  return JSON.parse(JSON.stringify(value, (key, current) => (VOLATILE_AUTH_FIELDS.has(key) ? undefined : current)))
}

export function assertUnchanged(before, after, label) {
  const left = JSON.stringify(comparableSnapshot(before))
  const right = JSON.stringify(comparableSnapshot(after))

  if (left !== right) {
    throw new Error(`El estado persistido de ${label} cambió después de una solicitud rechazada.`)
  }
}

export async function tournamentCatalogSnapshot() {
  const catalog = await listTournaments()
  return { database: catalog.database, names: [...catalog.names].sort() }
}

export async function sportingSnapshot(tournamentName, competitionName) {
  return sportingState(await readCompetitionIsolationState(tournamentName, competitionName))
}

export async function structureSnapshot(tournamentName, competitionName) {
  return readCompetitionStructure(tournamentName, competitionName)
}

export async function teamSnapshot(tournamentName, competitionName) {
  return teamSportingState(await readTeamCompetitionState(tournamentName, competitionName))
}

export async function finalStandingsSnapshot(tournamentName, competitionName) {
  const body = await readFinalStandings(tournamentName, competitionName)
  return body.standings
}

export async function tournamentSnapshot(page, tournamentId) {
  const response = await apiRequest(page, { path: `/tournaments/${tournamentId}`, expectedStatus: 200 })
  const tournament = response.body?.data ?? response.body

  return {
    id: tournament.id,
    name: tournament.name,
    location: tournament.location,
    start_date: tournament.start_date,
    end_date: tournament.end_date,
    status: tournament.status,
    closed_at: tournament.closed_at,
  }
}

export async function playersSnapshot(page) {
  const response = await apiRequest(page, {
    path: '/players?include_inactive=1&sort=id',
    expectedStatus: 200,
  })

  return collectionData(response.body).map((player) => ({
    id: player.id,
    first_name: player.first_name,
    last_name: player.last_name,
    nickname: player.nickname,
    active: player.active,
  }))
}

export async function rankingsSnapshot(page) {
  const response = await apiRequest(page, { path: '/rankings', expectedStatus: 200 })

  return collectionData(response.body).map((ranking) => ({
    id: ranking.id,
    name: ranking.name,
    competition_type: ranking.competition_type,
    season: ranking.season,
    active: ranking.active,
  }))
}

export async function playingTablesSnapshot(page, tournamentId) {
  const response = await apiRequest(page, {
    path: `/tournaments/${tournamentId}/playing-tables`,
    expectedStatus: 200,
  })

  return collectionData(response.body).map((table) => ({
    id: table.id,
    number: table.number,
    name: table.name,
    active: table.active,
  }))
}

export { sameSportingState }
