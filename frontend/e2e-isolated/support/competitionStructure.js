import { dockerPhp } from './reset.js'

function lastJson(stdout) {
  const line = stdout
    .trim()
    .split('\n')
    .findLast((item) => item.startsWith('{'))

  if (!line) {
    throw new Error('competition-structure no devolvió JSON.')
  }

  return JSON.parse(line)
}

export async function readCompetitionStructure(tournamentName, competitionName) {
  const { stdout } = await dockerPhp('tests/E2e/bin/competition-structure.php', [
    tournamentName,
    competitionName,
  ])
  const body = lastJson(stdout)

  if (body.database !== 'tdm_e2e') {
    throw new Error('La estructura de la competencia no salió de tdm_e2e.')
  }

  return body
}
