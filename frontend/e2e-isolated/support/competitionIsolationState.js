import { dockerPhp } from './reset.js'

function lastJson(stdout) {
  const line = stdout
    .trim()
    .split('\n')
    .findLast((item) => item.startsWith('{'))

  if (!line) {
    throw new Error('competition-isolation-state no devolvió JSON.')
  }

  return JSON.parse(line)
}

export function parseIsolationState(body) {
  if (!body || typeof body !== 'object') {
    throw new Error('El estado de aislamiento no es un objeto.')
  }

  if (body.database !== 'tdm_e2e') {
    throw new Error('El estado de aislamiento no salió de tdm_e2e.')
  }

  if (!body.tournament || typeof body.tournament !== 'object') {
    throw new Error('El estado de aislamiento no trae metadatos del torneo.')
  }

  if (!body.competition || typeof body.competition !== 'object') {
    throw new Error('El estado de aislamiento no trae la competencia.')
  }

  for (const key of ['entries', 'members', 'groups', 'games', 'origins', 'team_ties', 'standings']) {
    if (!Array.isArray(body[key])) {
      throw new Error(`El estado de aislamiento no trae ${key}.`)
    }
  }

  return body
}

export function sportingState(state) {
  const parsed = parseIsolationState(state)

  return {
    competition: parsed.competition,
    entries: parsed.entries,
    members: parsed.members,
    groups: parsed.groups,
    games: parsed.games,
    origins: parsed.origins,
    team_ties: parsed.team_ties,
    standings: parsed.standings,
  }
}

export function tournamentMetadata(state) {
  return parseIsolationState(state).tournament
}

export function sameSportingState(left, right) {
  return JSON.stringify(sportingState(left)) === JSON.stringify(sportingState(right))
}

export function memberCheckedIn(state, playerName) {
  const parsed = parseIsolationState(state)
  const member = parsed.members.find((item) => item.display_name === playerName)

  if (!member) {
    throw new Error(`El jugador ${playerName ?? '-'} no está inscripto en ${parsed.competition.name}.`)
  }

  return {
    checked_in: member.checked_in,
    checked_in_at: member.checked_in_at,
  }
}

export function playerRegistered(state, playerName) {
  return parseIsolationState(state).members.some((item) => item.display_name === playerName)
}

export async function readCompetitionIsolationState(tournamentName, competitionName) {
  const { stdout } = await dockerPhp('tests/E2e/bin/competition-isolation-state.php', [
    tournamentName,
    competitionName,
  ])

  return parseIsolationState(lastJson(stdout))
}
