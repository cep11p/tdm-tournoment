import { apiRequest, collectionData } from './apiSession.js'

export const DEMO_NAMES = {
  activeTournament: 'Torneo Demo TDM',
  finishedTournament: 'Torneo Demo TDM — Finalizado',
  registrationCompetition: 'Singles — Inscripción',
  groupsInProgressCompetition: 'Singles — Grupos en progreso',
  bracketCompetition: 'Singles — Eliminatoria',
  teamCompetition: 'Equipos — Eliminatoria',
  groupA: 'Grupo A',
  teamFinalRound: 'Final',
  singlesRanking: 'Ranking Singles 2026',
  doublesRanking: 'Ranking Dobles 2026',
}

export function uniqueMatch(items, predicate, label) {
  if (!Array.isArray(items)) {
    throw new Error(`No hay una lista para resolver ${label}.`)
  }

  const matches = items.filter(predicate)

  if (matches.length !== 1) {
    throw new Error(`La coincidencia de ${label} no es única: ${matches.length}.`)
  }

  return matches[0]
}

function bySchedule(left, right) {
  return (
    Number(left.group_round) - Number(right.group_round) ||
    Number(left.group_match) - Number(right.group_match) ||
    Number(left.id) - Number(right.id)
  )
}

export function uniqueScheduledGame(games, predicate, label) {
  const matches = games.filter(predicate)

  if (matches.length === 0) {
    throw new Error(`No hay ${label}.`)
  }

  const ordered = [...matches].sort(bySchedule)
  const first = ordered[0]

  if (first.group_round == null || first.group_match == null) {
    throw new Error(`${label} no tiene ronda y partido de grupo.`)
  }

  const sameSlot = ordered.filter(
    (game) => game.group_round === first.group_round && game.group_match === first.group_match,
  )

  if (sameSlot.length !== 1) {
    throw new Error(`La coincidencia de ${label} no es única.`)
  }

  return first
}

async function getData(page, path, expectedStatus = 200) {
  const response = await apiRequest(page, { path, expectedStatus })
  return response.body
}

async function resolveTournament(page, name, status) {
  const body = await getData(page, '/tournaments')
  const tournament = uniqueMatch(collectionData(body), (item) => item.name === name, `el torneo ${name}`)

  if (status && tournament.status !== status) {
    throw new Error(`El torneo ${name} no está en estado ${status}.`)
  }

  return tournament
}

async function resolveCompetition(page, tournament, name) {
  const body = await getData(page, `/tournaments/${tournament.id}/competitions`)
  const competition = uniqueMatch(
    collectionData(body),
    (item) => item.name === name && Number(item.tournament_id) === Number(tournament.id),
    `la competencia ${name}`,
  )

  return competition
}

async function resolveGroup(page, competition, name) {
  const body = await getData(page, `/competitions/${competition.id}/groups`)
  return uniqueMatch(
    collectionData(body),
    (item) => item.name === name && Number(item.competition_id) === Number(competition.id),
    `el grupo ${name} de ${competition.name}`,
  )
}

async function resolveRanking(page, name) {
  const body = await getData(page, '/rankings')
  return uniqueMatch(collectionData(body), (item) => item.name === name, `el ranking ${name}`)
}

export async function resolveDemoCatalog(page) {
  const activeTournament = await resolveTournament(page, DEMO_NAMES.activeTournament, 'in_progress')
  const finishedTournament = await resolveTournament(page, DEMO_NAMES.finishedTournament, 'finished')
  const registrationCompetition = await resolveCompetition(page, activeTournament, DEMO_NAMES.registrationCompetition)
  const groupsInProgressCompetition = await resolveCompetition(
    page,
    activeTournament,
    DEMO_NAMES.groupsInProgressCompetition,
  )
  const bracketCompetition = await resolveCompetition(page, activeTournament, DEMO_NAMES.bracketCompetition)
  const teamCompetition = await resolveCompetition(page, activeTournament, DEMO_NAMES.teamCompetition)
  const groupA = await resolveGroup(page, groupsInProgressCompetition, DEMO_NAMES.groupA)
  const gamesBody = await getData(page, `/competitions/${groupsInProgressCompetition.id}/games`)
  const groupGames = collectionData(gamesBody).filter((game) => Number(game.group_id) === Number(groupA.id))

  const pendingGame = uniqueScheduledGame(
    groupGames,
    (game) => game.status === 'pending' && game.is_bye !== true,
    'el partido pendiente del Grupo A',
  )

  const correctableGame = uniqueScheduledGame(
    groupGames,
    (game) => game.status === 'finished' && game.is_bye !== true && Array.isArray(game.sets) && game.sets.length > 0,
    'el partido finalizado corregible del Grupo A',
  )

  const bracketBody = await getData(page, `/competitions/${bracketCompetition.id}/bracket`)
  const bracket = bracketBody?.data

  if (!bracket || Number(bracket.competition_id) !== Number(bracketCompetition.id)) {
    throw new Error(`La competencia ${DEMO_NAMES.bracketCompetition} no tiene una llave única.`)
  }

  const teamBracketBody = await getData(page, `/competitions/${teamCompetition.id}/bracket`)
  const teamBracket = teamBracketBody?.data
  const teamTies = Array.isArray(teamBracket?.team_ties) ? teamBracket.team_ties : []
  const teamTie = uniqueMatch(
    teamTies,
    (item) => item.round === DEMO_NAMES.teamFinalRound && Number(item.competition_id) === Number(teamCompetition.id),
    'el enfrentamiento final de equipos',
  )

  return {
    activeTournament,
    finishedTournament,
    registrationCompetition,
    groupsInProgressCompetition,
    pendingGame,
    correctableGame,
    bracketCompetition,
    bracket,
    teamCompetition,
    teamTie,
    rankings: {
      singles: await resolveRanking(page, DEMO_NAMES.singlesRanking),
      doubles: await resolveRanking(page, DEMO_NAMES.doublesRanking),
    },
  }
}
