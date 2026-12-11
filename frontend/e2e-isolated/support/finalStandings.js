import { dockerPhp } from './reset.js'

function lastJson(stdout) {
  const line = stdout
    .trim()
    .split('\n')
    .findLast((item) => item.startsWith('{'))

  if (!line) {
    throw new Error('final-standings no devolvió JSON.')
  }

  return JSON.parse(line)
}

export async function readFinalStandings(tournamentName, competitionName) {
  const { stdout } = await dockerPhp('tests/E2e/bin/final-standings.php', [
    tournamentName,
    competitionName,
  ])
  const body = lastJson(stdout)

  if (body.database !== 'tdm_e2e' || !Array.isArray(body.standings)) {
    throw new Error('La clasificación final no salió de tdm_e2e.')
  }

  return body
}
