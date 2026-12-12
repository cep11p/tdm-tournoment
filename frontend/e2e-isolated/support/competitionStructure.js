import { expect } from './fixture.js'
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

export async function expectCompetitionStructure(tournamentName, competitionName, expected) {
  const structure = await readCompetitionStructure(tournamentName, competitionName)

  if (expected.format !== undefined) {
    expect(structure.format).toBe(expected.format)
  }

  if (expected.groups !== undefined) {
    expect(structure.groups_count).toBe(expected.groups)
  }

  if (expected.entries !== undefined) {
    expect(structure.group_entries_count).toBe(expected.entries)
  }

  if (expected.groupGames !== undefined) {
    expect(structure.group_games_count).toBe(expected.groupGames)
  }

  if (expected.origins !== undefined) {
    expect(structure.origins_count).toBe(expected.origins)
  }

  if (expected.bracketGames !== undefined) {
    expect(structure.bracket_games_count).toBe(expected.bracketGames)
  }

  return structure
}
