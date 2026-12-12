import { dockerPhp } from './reset.js'

function lastJson(stdout) {
  const line = stdout
    .trim()
    .split('\n')
    .findLast((item) => item.startsWith('{'))

  if (!line) {
    throw new Error('team-competition-state no devolvió JSON.')
  }

  return JSON.parse(line)
}

export async function readTeamCompetitionState(tournamentName, competitionName) {
  const { stdout } = await dockerPhp('tests/E2e/bin/team-competition-state.php', [
    tournamentName,
    competitionName,
  ])
  const body = lastJson(stdout)

  if (body.database !== 'tdm_e2e' || !Array.isArray(body.entries) || !Array.isArray(body.team_ties)) {
    throw new Error('El estado de la competencia por equipos no salió de tdm_e2e.')
  }

  return body
}

export function sportingState(state) {
  return {
    competition: state.competition,
    entries: state.entries,
    groups: state.groups,
    origins: state.origins,
    team_ties: state.team_ties,
  }
}
