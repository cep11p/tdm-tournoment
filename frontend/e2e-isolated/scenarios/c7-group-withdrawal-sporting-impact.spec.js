import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { collectionData, apiRequest } from '../support/apiSession.js'
import { readCompetitionIsolationState } from '../support/competitionIsolationState.js'
import { DEMO_NAMES } from '../support/demoCatalog.js'
import { readFinalStandings } from '../support/finalStandings.js'
import { expect, test } from '../support/fixture.js'
import { compareNames, originLabel } from '../support/groupRanking.js'
import {
  backToCompetition,
  backToCompetitionDetail,
  backToTournament,
  competitionRow,
  loginAsOrganizer,
  openCompetitionByName,
  openTournamentByName,
  tournamentRow,
} from '../support/navigation.js'
import { rankingsSnapshot } from '../support/persistence.js'
import { fillSets } from '../support/recordSet.js'
import { listTournaments } from '../support/reset.js'
import {
  closeRecordedBracketResult,
  closeRecordedGroupResult,
  openBracketResult,
  openScopedResult,
  saveStraightSets,
} from '../support/resultsUi.js'
import { createPhaseTimer } from '../support/timing.js'
import {
  confirmCloseTournament,
  confirmGenerateGroups,
  confirmSinglesRegistration,
  createTournament,
  expectTournamentClosed,
  fillCompetitionForm,
  findSinglesPlayerRow,
  generateBracket,
  generateNextRound,
  openBracketGeneration,
  openCloseTournamentDialog,
  openCreateCompetitionDialog,
  openGenerateGroupsDialog,
  openSinglesRegistration,
  saveCompetition,
} from '../support/tournamentFlow.js'
import {
  bracketArticle,
  DEFAULT_LOCATION,
  executionDate,
  expectOrigins,
  expectStanding,
  matchupLabel,
  openSection,
  podiumCard,
  resultDialog,
  summaryValue,
  thirdPlaceBlock,
} from '../support/ui.js'

const TOURNAMENT = 'C7 Retiro'
const COMPETITION = 'C7 Singles'
const LOCATION = DEFAULT_LOCATION
const GROUP_A = 'Grupo A'
const GROUP_B = 'Grupo B'
const NOTES = 'Lesión durante la fase de grupos'
const PLAYERS = [
  'Carlos Perez',
  'Juan Gomez',
  'Pedro Ruiz',
  'Marcos Diaz',
  'Luis Lopez',
  'Martin Castro',
  'Diego Silva',
  'Nicolas Torres',
]

function samePair(left, right, pair) {
  return (left === pair[0] && right === pair[1]) || (left === pair[1] && right === pair[0])
}

function earlierName(left, right) {
  return compareNames(left, right) <= 0 ? left : right
}

function namesByOrder(names) {
  return [...names].sort(compareNames)
}

function groupOf(state, name) {
  const group = state.groups.find((item) => item.name === name)

  if (!group) {
    throw new Error(`No está ${name}.`)
  }

  return group
}

function groupGames(state, groupName) {
  return state.games.filter((game) => game.stage === 'group' && game.group_name === groupName)
}

function findGame(games, left, right) {
  const game = games.find((item) => samePair(item.entry1, item.entry2, [left, right]))

  if (!game) {
    throw new Error(`Falta el partido ${left} vs ${right}.`)
  }

  return game
}

function involves(game, name) {
  return game.entry1 === name || game.entry2 === name
}

function sportingGame(game) {
  return {
    id: game.id,
    entry1: game.entry1,
    entry2: game.entry2,
    winner: game.winner,
    status: game.status,
    finished_at: game.finished_at ?? null,
    sets: (game.sets ?? []).map((set) => ({
      set_number: set.set_number,
      player1_score: set.player1_score,
      player2_score: set.player2_score,
    })),
  }
}

function sortGames(games) {
  return [...games].sort((left, right) => left.id - right.id)
}

function normalizeApiGame(game) {
  const entry1 = game.side1?.display_name ?? null
  const entry2 = game.side2?.display_name ?? null
  let winner = null

  if (game.winner_entry_id != null && game.side1?.competition_entry_id === game.winner_entry_id) {
    winner = entry1
  }

  if (game.winner_entry_id != null && game.side2?.competition_entry_id === game.winner_entry_id) {
    winner = entry2
  }

  return {
    id: game.id,
    group_id: game.group_id,
    entry1,
    entry2,
    winner,
    status: game.status,
    finished_at: game.finished_at ?? null,
    sets: (game.sets ?? []).map((set) => ({
      set_number: set.set_number,
      player1_score: set.player1_score,
      player2_score: set.player2_score,
    })),
  }
}

async function readCompetitionGames(page, competitionId) {
  const response = await apiRequest(page, {
    path: `/competitions/${competitionId}/games`,
    expectedStatus: 200,
  })

  return collectionData(response.body).map(normalizeApiGame)
}

async function readGroupPlayers(page, groupId) {
  const response = await apiRequest(page, {
    path: `/groups/${groupId}/players`,
    expectedStatus: 200,
  })

  return collectionData(response.body).map((player) => ({
    display_name: player.display_name,
    status: player.status,
    status_reason: player.status_reason,
    status_notes: player.status_notes,
    status_changed_at: player.status_changed_at,
  }))
}

async function readGroupStandings(page, groupId) {
  const response = await apiRequest(page, {
    path: `/groups/${groupId}/standings`,
    expectedStatus: 200,
  })

  return {
    meta: response.body?.meta ?? {},
    rows: collectionData(response.body).map((row, index) => ({
      display_name: row.display_name,
      position: index + 1,
      won: row.won,
      lost: row.lost,
      eligible_for_qualification: row.eligible_for_qualification,
      group_player_status: row.group_player_status,
      requires_manual_tiebreak: row.requires_manual_tiebreak,
    })),
  }
}

async function rankingStandings(page, rankingId) {
  const response = await apiRequest(page, {
    path: `/rankings/${rankingId}/standings`,
    expectedStatus: 200,
  })

  return collectionData(response.body).map((row) => ({
    position: row.position,
    player_id: row.player_id,
    display_name: row.display_name,
    points: row.points,
    events_count: row.events_count,
  }))
}

async function rankingHistory(page, rankingId, playerId) {
  const response = await apiRequest(page, {
    path: `/rankings/${rankingId}/players/${playerId}/transactions`,
    expectedStatus: 200,
  })

  return response.body?.data ?? response.body
}

function rankingRow(standings, playerId) {
  return standings.find((row) => row.player_id === playerId) ?? { points: 0, events_count: 0 }
}

function competitionTransactions(history) {
  return (history.transactions ?? [])
    .filter((row) => row.competition_name === COMPETITION)
    .map((row) => ({
      competition_name: row.competition_name,
      result_label: row.result_label,
      position: row.position,
      position_range_end: row.position_range_end,
      points: row.points,
    }))
}

async function rankingLedger(page, rankingId, playerIds) {
  const histories = {}

  for (const name of PLAYERS) {
    histories[name] = competitionTransactions(await rankingHistory(page, rankingId, playerIds[name]))
  }

  return {
    standings: await rankingStandings(page, rankingId),
    histories,
  }
}

function matchCard(page, left, right) {
  return page.locator('li').filter({ hasText: left }).filter({ hasText: right })
}

async function revealMatch(page, left, right) {
  const card = matchCard(page, left, right)
  await expect(card).toHaveCount(1)

  if (!(await card.isVisible())) {
    const details = card.locator('xpath=ancestor::details[1]')

    if ((await details.getAttribute('open')) === null) {
      await details.locator('summary').click()
    }
  }

  await expect(card).toBeVisible()
  return card
}

async function revealGroupMatches(page, pairs) {
  for (const [left, right] of pairs) {
    await revealMatch(page, left, right)
  }
}

async function openGroup(page, groupName) {
  await openSection(page, /Fase de grupos/)
  const row = page.getByRole('row').filter({ hasText: groupName })
  const matchesLink = row.getByRole('link', { name: 'Ver partidos' })

  if ((await matchesLink.count()) > 0) {
    await matchesLink.click()
  } else {
    await row.getByRole('link', { name: 'Abrir grupo' }).click()
  }
  await expect(page.getByRole('heading', { name: new RegExp(groupName) })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Participante' })).toBeVisible()
}

async function openMatchResult(page, left, right) {
  const card = await revealMatch(page, left, right)
  await card.getByRole('button', { name: 'Cargar resultado' }).click()

  const dialog = resultDialog(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()

  const label = await matchupLabel(dialog)
  const [sideLeft, sideRight] = label.split(' vs ').map((name) => name.trim())

  if (!samePair(sideLeft, sideRight, [left, right])) {
    throw new Error(`Se abrió ${label} en lugar de ${left} vs ${right}.`)
  }

  return dialog
}

async function closeResultIfOpen(page) {
  const dialog = resultDialog(page)

  if (await dialog.isVisible()) {
    await closeRecordedGroupResult(dialog)
  }
}

async function playStraight(page, left, right, winner) {
  const dialog = await openMatchResult(page, left, right)
  await saveStraightSets(dialog, winner)
  await expect(dialog.getByText('Resultado registrado correctamente.')).toBeVisible()
  await closeResultIfOpen(page)
  await expect(await revealMatch(page, left, right)).toContainText(`Ganador: ${winner}`)
}

async function saveFirstSet(page, left, right, winner) {
  const dialog = await openMatchResult(page, left, right)
  await fillSets(dialog, [{ winnerPoints: 11, loserPoints: 5, winner }])
  await dialog.getByRole('button', { name: 'Guardar resultado' }).click()
  await expect(dialog.getByText('Resultado registrado correctamente.')).toBeVisible()
  await closeResultIfOpen(page)
  await expect((await revealMatch(page, left, right)).getByText('En curso', { exact: true })).toBeVisible()
}

function assertStraightSets(game, winner) {
  expect(game.sets).toHaveLength(2)

  for (const set of game.sets) {
    const winnerScore = game.entry1 === winner ? set.player1_score : set.player2_score
    const loserScore = game.entry1 === winner ? set.player2_score : set.player1_score
    expect(winnerScore).toBe(11)
    expect(loserScore).toBe(5)
  }
}

function assertPartialSetWonBy(game, winner) {
  expect(game.sets).toHaveLength(1)
  const set = game.sets[0]
  const winnerScore = game.entry1 === winner ? set.player1_score : set.player2_score
  const loserScore = game.entry1 === winner ? set.player2_score : set.player1_score
  expect(winnerScore).toBe(11)
  expect(loserScore).toBe(5)
}

function setLeader(game) {
  let player1Sets = 0
  let player2Sets = 0

  for (const set of game.sets ?? []) {
    if (set.player1_score > set.player2_score) {
      player1Sets += 1
    } else if (set.player2_score > set.player1_score) {
      player2Sets += 1
    }
  }

  if (player1Sets === player2Sets) {
    return null
  }

  return player1Sets > player2Sets ? game.entry1 : game.entry2
}

function expectStandingRow(rows, name, expected) {
  const row = rows.find((item) => item.display_name === name)

  if (!row) {
    throw new Error(`No está ${name} en las posiciones.`)
  }

  expect(row).toMatchObject(expected)
}

function knockoutPlan(groupA, groupB) {
  const semifinals = [
    {
      left: groupA[2],
      right: groupB[1],
      origins: {
        [groupA[2]]: originLabel(1, GROUP_A),
        [groupB[1]]: originLabel(2, GROUP_B),
      },
    },
    {
      left: groupB[0],
      right: groupA[3],
      origins: {
        [groupB[0]]: originLabel(1, GROUP_B),
        [groupA[3]]: originLabel(2, GROUP_A),
      },
    },
  ].map((match) => {
    const winner = earlierName(match.left, match.right)
    const loser = winner === match.left ? match.right : match.left
    return { ...match, winner, loser }
  })

  const finalists = semifinals.map((match) => match.winner)
  const thirdPlayers = semifinals.map((match) => match.loser)
  const finalWinner = earlierName(finalists[0], finalists[1])
  const thirdWinner = earlierName(thirdPlayers[0], thirdPlayers[1])

  return {
    semifinals,
    final: {
      winner: finalWinner,
      loser: finalists.find((name) => name !== finalWinner),
    },
    third: {
      winner: thirdWinner,
      loser: thirdPlayers.find((name) => name !== thirdWinner),
    },
    excluded: [groupA[0], groupA[1], groupB[2], groupB[3]],
  }
}

function expectedClassification(plan, groupA, groupB) {
  const band = (names, position, positionRangeEnd) =>
    [...names].sort(compareNames).map((display_name) => ({
      display_name,
      position,
      position_range_end: positionRangeEnd,
      source: 'group_stage',
    }))

  return [
    { display_name: plan.final.winner, position: 1, position_range_end: 1, source: 'final' },
    { display_name: plan.final.loser, position: 2, position_range_end: 2, source: 'final' },
    {
      display_name: plan.third.winner,
      position: 3,
      position_range_end: 3,
      source: 'third_place_playoff',
    },
    {
      display_name: plan.third.loser,
      position: 4,
      position_range_end: 4,
      source: 'third_place_playoff',
    },
    ...band([groupA[1], groupB[2]], 5, 6),
    ...band([groupA[0], groupB[3]], 7, 8),
  ]
}

function expectedAward(name, plan, groupA, groupB) {
  if (name === plan.final.winner) {
    return { result_label: 'Campeón', points: 100, position: 1, position_range_end: 1 }
  }

  if (name === plan.final.loser) {
    return { result_label: 'Subcampeón', points: 70, position: 2, position_range_end: 2 }
  }

  if (name === plan.third.winner) {
    return { result_label: 'Tercer puesto', points: 50, position: 3, position_range_end: 3 }
  }

  if (name === plan.third.loser) {
    return { result_label: 'Cuarto puesto', points: 40, position: 4, position_range_end: 4 }
  }

  if (name === groupA[1] || name === groupB[2]) {
    return { result_label: 'Fase de grupos', points: 2, position: 5, position_range_end: 6 }
  }

  if (name === groupA[0] || name === groupB[3]) {
    return { result_label: 'Fase de grupos', points: 2, position: 7, position_range_end: 8 }
  }

  throw new Error(`No hay premio esperado para ${name}.`)
}

async function playBracketMatch(page, match) {
  const article = bracketArticle(page, match.left ?? match.winner, match.right ?? match.loser)
  await expect(article).toHaveCount(1)

  if (match.origins) {
    await expectOrigins(article, match.origins)
  }

  await openBracketResult(article)
  const dialog = resultDialog(page)
  await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()
  await saveStraightSets(dialog, match.winner)
  await closeRecordedBracketResult(dialog)
  await expect(article).toContainText(`Ganador: ${match.winner}`)
}

async function playThirdPlace(page, match) {
  const block = thirdPlaceBlock(page)
  await openScopedResult(block)
  const dialog = resultDialog(page)
  await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()
  await saveStraightSets(dialog, match.winner)
  await closeRecordedBracketResult(dialog)
  await expect(page.getByText(`Ganador: ${match.winner}`).first()).toBeVisible()
}

async function expectWithdrawnUi(page, withdrawn) {
  const row = page.getByRole('row').filter({ hasText: withdrawn })
  await expect(row).toContainText('Retirado')
  await expect(row).toContainText('No clasifica')
  await expect(row).toContainText(`Notas: ${NOTES}`)
  await expect(row.getByRole('button', { name: 'Retirar o descalificar' })).toHaveCount(0)
}

test('C7: retiro durante la fase de grupos y su impacto deportivo', async ({ page, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const { phase, finish } = createPhaseTimer('C7')
  const date = executionDate()
  const findings = []

  let groupA = []
  let groupB = []
  let groupAId = null
  let groupBId = null
  let competitionId = null
  let beforeWithdrawal = null
  let unaffectedBefore = null
  let groupBBefore = null
  let finishedBefore = null
  let rankingId = null
  let rankingBaseline = null
  let playerIds = null
  let plan = null
  let classification = null
  let ledgerAfterAward = null

  await phase('sesión', async () => {
    const profile = await loginAsOrganizer(page)
    expect(profile?.capabilities?.table_allocation_enabled).toBe(false)
  })

  await phase('ranking inicial', async () => {
    const rankings = await rankingsSnapshot(page)
    const singles = rankings.find((item) => item.name === DEMO_NAMES.singlesRanking)
    expect(singles?.id).toBeTruthy()
    rankingId = singles.id
    rankingBaseline = await rankingStandings(page, rankingId)
  })

  await phase('torneo', async () => {
    await createTournament(page, { name: TOURNAMENT, location: LOCATION, date })
    const row = tournamentRow(page, TOURNAMENT)
    await expect(row).toContainText('Borrador')
    const catalog = await listTournaments()
    expect(catalog.database).toBe('tdm_e2e')
    expect(catalog.names).toContain(TOURNAMENT)
    await openTournamentByName(page, TOURNAMENT)
  })

  await phase('competencia', async () => {
    const dialog = await openCreateCompetitionDialog(page)
    await fillCompetitionForm(dialog, {
      name: COMPETITION,
      category: 'Libre',
      type: 'singles',
      format: 'groups_knockout',
      pointsPerSet: '11',
      qualifiedPerGroup: '2',
      thirdPlace: 'playoff',
      bestOf: { groupStage: '3', knockoutStage: '3', semifinal: '3', final: '3' },
    })
    await saveCompetition(dialog)
    await expect(competitionRow(page, COMPETITION)).toContainText('Sin grupos')
    await openCompetitionByName(page, COMPETITION)
    await expect(page.getByText('Libre · Individual')).toBeVisible()
  })

  await phase('inscripción', async () => {
    const dialog = await openSinglesRegistration(page, COMPETITION)

    for (const player of PLAYERS) {
      const row = await findSinglesPlayerRow(dialog, player)
      await row.getByRole('checkbox').check()
    }

    await expect(dialog.getByText('8 seleccionados')).toBeVisible()
    await confirmSinglesRegistration(dialog)

    for (const player of PLAYERS) {
      await expect(page.getByText(player, { exact: true })).toBeVisible()
    }
  })

  await phase('grupos', async () => {
    await backToCompetition(page, COMPETITION)
    const dialog = await openGenerateGroupsDialog(page)
    await expect(dialog.getByRole('spinbutton', { name: 'Cantidad de grupos' })).toHaveValue('2')
    await expect(dialog.getByText('8 jugadores · 2 grupos')).toBeVisible()
    await expect(dialog.getByText('Distribución estimada: 4 y 4 jugadores')).toBeVisible()
    await confirmGenerateGroups(dialog)

    for (const groupName of [GROUP_A, GROUP_B]) {
      const row = page.getByRole('row').filter({ hasText: groupName })
      await expect(row.getByRole('cell').nth(1)).toHaveText('4')
      await expect(row.getByRole('cell').nth(2)).toHaveText('0/6')
    }

    const state = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    competitionId = state.competition.id
    groupAId = groupOf(state, GROUP_A).id
    groupBId = groupOf(state, GROUP_B).id
    groupA = namesByOrder(groupOf(state, GROUP_A).entries.map((entry) => entry.display_name))
    groupB = namesByOrder(groupOf(state, GROUP_B).entries.map((entry) => entry.display_name))
    expect(groupA).toHaveLength(4)
    expect(groupB).toHaveLength(4)
    expect([...groupA, ...groupB].sort(compareNames)).toEqual([...PLAYERS].sort(compareNames))
    expect(groupGames(state, GROUP_A)).toHaveLength(6)
    expect(groupGames(state, GROUP_B)).toHaveLength(6)
    playerIds = Object.fromEntries(state.members.map((member) => [member.display_name, member.player_id]))

    await test.info().attach('grupos.json', {
      body: JSON.stringify({ groupA, groupB }, null, 2),
      contentType: 'application/json',
    })
  })

  const [a1, a2, a3, a4] = groupA
  const [b1, b2, b3, b4] = groupB

  await phase('preparación del retiro', async () => {
    await openGroup(page, GROUP_A)
    await playStraight(page, a1, a2, a1)
    await saveFirstSet(page, a1, a3, a1)
    await expect((await revealMatch(page, a1, a4)).getByText('Pendiente', { exact: true })).toBeVisible()

    const games = await readCompetitionGames(page, competitionId)
    const groupAGames = games.filter((game) => game.group_id === groupAId)
    const groupBGames = games.filter((game) => game.group_id === groupBId)
    const finished = findGame(groupAGames, a1, a2)
    const partial = findGame(groupAGames, a1, a3)
    const pending = findGame(groupAGames, a1, a4)

    expect(finished.status).toBe('finished')
    expect(finished.winner).toBe(a1)
    expect(finished.finished_at).toBeTruthy()
    assertStraightSets(finished, a1)
    expect(partial.status).toBe('in_progress')
    expect(partial.winner).toBeNull()
    assertPartialSetWonBy(partial, a1)
    expect(pending.status).toBe('pending')
    expect(pending.sets).toHaveLength(0)
    expect(groupBGames.every((game) => game.status === 'pending' && game.sets.length === 0)).toBe(true)

    beforeWithdrawal = {
      finished: sportingGame(finished),
      partial: sportingGame(partial),
      pending: sportingGame(pending),
    }
    finishedBefore = sportingGame(finished)
    unaffectedBefore = sortGames(
      groupAGames.filter((game) => !involves(game, a1)).map(sportingGame),
    )
    groupBBefore = sortGames(groupBGames.map(sportingGame))
    expect(unaffectedBefore).toHaveLength(3)
  })

  await phase('retiro', async () => {
    const row = page.getByRole('row').filter({ hasText: a1 })
    await row.getByRole('button', { name: 'Retirar o descalificar' }).click()

    const dialog = page.getByRole('dialog', { name: 'Cambiar estado del jugador' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(a1)
    await expect(dialog.getByLabel('Estado')).toHaveValue('withdrawn')
    await expect(dialog).toContainText(
      'Esta acción cerrará automáticamente los partidos pendientes o en curso del jugador a favor de sus rivales. No se modificarán partidos ya finalizados.',
    )
    await dialog.getByLabel('Estado').selectOption('withdrawn')
    await dialog.getByLabel('Motivo').selectOption({ label: 'Lesión' })
    await dialog.getByLabel('Notas (opcional)').fill(NOTES)
    await dialog.getByRole('button', { name: 'Confirmar' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Estado del jugador actualizado correctamente.')).toBeVisible()
  })

  await phase('comprobaciones posteriores', async () => {
    await expectWithdrawnUi(page, a1)
    await expectStanding(page, a1, { position: 4, won: 1, lost: 2, status: 'No clasifica' })
    await expect(page.getByRole('button', { name: 'Retirar o descalificar' })).toHaveCount(3)

    const finishedCard = await revealMatch(page, a1, a2)
    await expect(finishedCard.getByText('Finalizado', { exact: true })).toBeVisible()
    await expect(finishedCard).toContainText(`Ganador: ${a1}`)
    await expect(finishedCard).toContainText('Detalle:')

    const partialCard = await revealMatch(page, a1, a3)
    await expect(partialCard.getByText('Finalizado', { exact: true })).toBeVisible()
    await expect(partialCard).toContainText(`Ganador: ${a3}`)
    await expect(partialCard).toContainText('Detalle:')

    const closedCard = await revealMatch(page, a1, a4)
    await expect(closedCard.getByText('Finalizado', { exact: true })).toBeVisible()
    await expect(closedCard).toContainText(`Ganador: ${a4}`)
    await expect(closedCard.getByText(/Detalle:/)).toHaveCount(0)
    const closedText = (await closedCard.innerText()).replace(/\s+/g, ' ').trim()
    findings.push(`El partido ${a1} vs ${a4} se cerró sin sets. Tarjeta: ${closedText}`)

    const games = await readCompetitionGames(page, competitionId)
    const groupAGames = games.filter((game) => game.group_id === groupAId)
    const groupBGames = games.filter((game) => game.group_id === groupBId)
    const finished = findGame(groupAGames, a1, a2)
    const partial = findGame(groupAGames, a1, a3)
    const closed = findGame(groupAGames, a1, a4)

    expect(sportingGame(finished)).toEqual(finishedBefore)
    expect(partial.status).toBe('finished')
    expect(partial.winner).toBe(a3)
    expect(partial.finished_at).toBeTruthy()
    assertPartialSetWonBy(partial, a1)
    expect(partial.sets).toEqual(beforeWithdrawal.partial.sets)
    expect(closed.status).toBe('finished')
    expect(closed.winner).toBe(a4)
    expect(closed.finished_at).toBeTruthy()
    expect(closed.sets).toHaveLength(0)

    expect(sortGames(groupAGames.filter((game) => !involves(game, a1)).map(sportingGame))).toEqual(
      unaffectedBefore,
    )
    expect(sortGames(groupBGames.map(sportingGame))).toEqual(groupBBefore)

    const players = await readGroupPlayers(page, groupAId)
    const withdrawn = players.find((player) => player.display_name === a1)
    expect(withdrawn.status).toBe('withdrawn')
    expect(withdrawn.status_reason).toBe('injury')
    expect(withdrawn.status_notes).toBe(NOTES)
    expect(withdrawn.status_changed_at).toBeTruthy()
    expect(players.filter((player) => player.display_name !== a1).every((player) => player.status === 'active')).toBe(
      true,
    )

    const state = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    expect(state.entries.find((entry) => entry.display_name === a1)?.status).toBe('active')
    expect(groupOf(state, GROUP_A).entries.find((entry) => entry.display_name === a1)).toMatchObject({
      status: 'withdrawn',
      status_reason: 'injury',
    })

    const standings = await readGroupStandings(page, groupAId)
    expectStandingRow(standings.rows, a1, {
      position: 4,
      won: 1,
      lost: 2,
      eligible_for_qualification: false,
      group_player_status: 'withdrawn',
    })
    expectStandingRow(standings.rows, a2, { won: 0, lost: 1, group_player_status: 'active' })
    expectStandingRow(standings.rows, a3, { won: 1, lost: 0, group_player_status: 'active' })
    expectStandingRow(standings.rows, a4, { won: 1, lost: 0, group_player_status: 'active' })

    const leader = setLeader(partial)
    const cardText = await partialCard.innerText()
    if (leader && leader !== partial.winner) {
      findings.push(
        `El partido ${a1} vs ${a3} muestra un marcador de sets a favor de ${leader} y como ganador a ${partial.winner}. Texto: ${cardText.replace(/\s+/g, ' ').trim()}`,
      )
    } else {
      findings.push(
        `El partido ${a1} vs ${a3} conservó el set parcial sin contradicción visible entre marcador y ganador. Texto: ${cardText.replace(/\s+/g, ' ').trim()}`,
      )
    }

    console.error(`C7 hallazgo: ${findings[findings.length - 1]}`)
    await test.info().attach('hallazgos.txt', {
      body: findings.join('\n'),
      contentType: 'text/plain',
    })
  })

  await phase('persistencia del retiro', async () => {
    await page.reload()
    await expect(page.getByRole('heading', { name: new RegExp(GROUP_A) })).toBeVisible()
    await expectWithdrawnUi(page, a1)
    await expectStanding(page, a1, { position: 4, won: 1, lost: 2, status: 'No clasifica' })

    const games = await readCompetitionGames(page, competitionId)
    const groupAGames = games.filter((game) => game.group_id === groupAId)
    expect(sportingGame(findGame(groupAGames, a1, a2))).toEqual(finishedBefore)
    expect(findGame(groupAGames, a1, a3).winner).toBe(a3)
    assertPartialSetWonBy(findGame(groupAGames, a1, a3), a1)
    expect(findGame(groupAGames, a1, a4).winner).toBe(a4)
    expect(findGame(groupAGames, a1, a4).sets).toHaveLength(0)
    expect(sortGames(games.filter((game) => game.group_id === groupBId).map(sportingGame))).toEqual(groupBBefore)
  })

  await phase('completar grupos', async () => {
    await playStraight(page, a3, a2, a3)
    await playStraight(page, a3, a4, a3)
    await playStraight(page, a4, a2, a4)

    await expect(page.getByText('Todos los partidos finalizados')).toBeVisible()
    await expect(page.getByText('Desempate')).toHaveCount(0)
    await expectStanding(page, a3, { position: 1, won: 3, lost: 0, status: 'Clasifica' })
    await expectStanding(page, a4, { position: 2, won: 2, lost: 1, status: 'Clasifica' })
    await expectStanding(page, a2, { position: 3, won: 0, lost: 3, status: 'Eliminado' })
    await expectStanding(page, a1, { position: 4, won: 1, lost: 2, status: 'No clasifica' })
    await expectWithdrawnUi(page, a1)

    const groupAStandings = await readGroupStandings(page, groupAId)
    expect(groupAStandings.meta.requires_manual_tiebreak).toBe(false)
    expect(groupAStandings.meta.standings_are_provisional).toBe(false)
    expect(groupAStandings.rows.map((row) => row.display_name)).toEqual([a3, a4, a2, a1])
    expectStandingRow(groupAStandings.rows, a3, {
      position: 1,
      won: 3,
      lost: 0,
      eligible_for_qualification: true,
      requires_manual_tiebreak: false,
    })
    expectStandingRow(groupAStandings.rows, a4, {
      position: 2,
      won: 2,
      lost: 1,
      eligible_for_qualification: true,
      requires_manual_tiebreak: false,
    })
    expectStandingRow(groupAStandings.rows, a2, {
      position: 3,
      won: 0,
      lost: 3,
      eligible_for_qualification: true,
      requires_manual_tiebreak: false,
    })
    expectStandingRow(groupAStandings.rows, a1, {
      position: 4,
      won: 1,
      lost: 2,
      eligible_for_qualification: false,
      group_player_status: 'withdrawn',
      requires_manual_tiebreak: false,
    })

    await backToCompetition(page, COMPETITION)
    await openGroup(page, GROUP_B)

    const groupBMatches = [
      [b1, b2],
      [b1, b3],
      [b1, b4],
      [b2, b3],
      [b2, b4],
      [b3, b4],
    ]

    for (const [left, right] of groupBMatches) {
      await playStraight(page, left, right, earlierName(left, right))
    }

    await expect(page.getByText('Todos los partidos finalizados')).toBeVisible()
    await expect(page.getByText('Desempate')).toHaveCount(0)
    await expectStanding(page, b1, { position: 1, won: 3, lost: 0, status: 'Clasifica' })
    await expectStanding(page, b2, { position: 2, won: 2, lost: 1, status: 'Clasifica' })
    await expectStanding(page, b3, { position: 3, won: 1, lost: 2, status: 'Eliminado' })
    await expectStanding(page, b4, { position: 4, won: 0, lost: 3, status: 'Eliminado' })

    const groupBStandings = await readGroupStandings(page, groupBId)
    expect(groupBStandings.meta.requires_manual_tiebreak).toBe(false)
    expect(groupBStandings.meta.standings_are_provisional).toBe(false)
    expect(groupBStandings.rows.map((row) => row.display_name)).toEqual([b1, b2, b3, b4])
    expectStandingRow(groupBStandings.rows, b1, {
      position: 1,
      won: 3,
      lost: 0,
      eligible_for_qualification: true,
    })
    expectStandingRow(groupBStandings.rows, b2, {
      position: 2,
      won: 2,
      lost: 1,
      eligible_for_qualification: true,
    })
    expectStandingRow(groupBStandings.rows, b3, {
      position: 3,
      won: 1,
      lost: 2,
      eligible_for_qualification: true,
    })
    expectStandingRow(groupBStandings.rows, b4, {
      position: 4,
      won: 0,
      lost: 3,
      eligible_for_qualification: true,
    })

    await backToCompetition(page, COMPETITION)
    await openSection(page, /Fase de grupos/)
    await expect(page.getByRole('row').filter({ hasText: GROUP_A })).toContainText('Con bajas')
    await expect(page.getByRole('row').filter({ hasText: GROUP_A })).toContainText('1 jugador con baja (1 retirado)')
    await expect(page.getByRole('row').filter({ hasText: GROUP_B })).toContainText('Posiciones definidas')
    await expect(page.getByText('Desempate')).toHaveCount(0)
    await expect(page.getByText('Lista para generar llave', { exact: true })).toBeVisible()
  })

  plan = knockoutPlan(groupA, groupB)
  classification = expectedClassification(plan, groupA, groupB)

  await phase('llave', async () => {
    await openBracketGeneration(page, COMPETITION)
    await generateBracket(page)
    await expect(summaryValue(page, 'Tamaño')).toHaveText('4')
    await expect(summaryValue(page, 'Pases directos')).toHaveText('0')
    await expect(summaryValue(page, 'Ronda inicial')).toHaveText('Semifinal')
    await expect(page.getByRole('heading', { name: 'Semifinal', exact: true }).first()).toBeVisible()

    for (const match of plan.semifinals) {
      const article = bracketArticle(page, match.left, match.right)
      await expect(article).toHaveCount(1)
      await expect(article).toContainText(match.left)
      await expect(article).toContainText(match.right)
      await expectOrigins(article, match.origins)
    }

    for (const name of [a3, a4, b1, b2]) {
      await expect(page.getByText(name, { exact: true }).first()).toBeVisible()
    }

    for (const name of plan.excluded) {
      await expect(page.getByText(name, { exact: true })).toHaveCount(0)
    }

    const state = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    expect(state.origins).toEqual(
      [
        { display_name: a3, group_name: GROUP_A, group_position: 1 },
        { display_name: a4, group_name: GROUP_A, group_position: 2 },
        { display_name: b1, group_name: GROUP_B, group_position: 1 },
        { display_name: b2, group_name: GROUP_B, group_position: 2 },
      ].sort((left, right) => left.display_name.localeCompare(right.display_name, 'es')),
    )

    for (const name of plan.excluded) {
      expect(state.origins.some((origin) => origin.display_name === name)).toBe(false)
    }

    const bracketPlayers = state.games
      .filter((game) => game.stage === 'bracket')
      .flatMap((game) => [game.entry1, game.entry2])
      .filter(Boolean)
    expect([...new Set(bracketPlayers)].sort(compareNames)).toEqual([a3, a4, b1, b2].sort(compareNames))
  })

  await phase('eliminatoria', async () => {
    for (const match of plan.semifinals) {
      await playBracketMatch(page, match)
    }

    await expect(page.getByRole('button', { name: 'Generar siguiente ronda' })).toBeVisible()
    await generateNextRound(page)
    await expect(page.getByText('Partido por tercer puesto', { exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Final', exact: true }).first()).toBeVisible()

    await playThirdPlace(page, plan.third)
    await playBracketMatch(page, {
      left: plan.final.winner,
      right: plan.final.loser,
      winner: plan.final.winner,
      loser: plan.final.loser,
    })

    await expect(podiumCard(page, 'Campeón')).toContainText(plan.final.winner)
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.loser)
    await expect(podiumCard(page, '3.º puesto')).toContainText(plan.third.winner)
    await expect(podiumCard(page, '4.º puesto')).toContainText(plan.third.loser)
  })

  await phase('clasificación final y ranking', async () => {
    await backToCompetitionDetail(page, COMPETITION)
    await expect(page.getByText('Finalizada', { exact: true })).toBeVisible()
    await expect(page.locator('article').filter({ hasText: '🏆 Campeón' })).toContainText(plan.final.winner)
    await expect(page.locator('article').filter({ hasText: 'Subcampeón' })).toContainText(plan.final.loser)
    await expect(page.locator('article').filter({ hasText: '🥉 3.º puesto' })).toContainText(plan.third.winner)
    await expect(page.locator('article').filter({ hasText: '4.º puesto' })).toContainText(plan.third.loser)

    const beforeClose = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(beforeClose.tournament_status).toBe('draft')
    expect(beforeClose.standings).toEqual(classification)

    const state = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    expect(state.standings).toEqual(classification)
    expect(state.entries.find((entry) => entry.display_name === a1)?.status).toBe('active')
    expect(groupOf(state, GROUP_A).entries.find((entry) => entry.display_name === a1)?.status).toBe('withdrawn')

    ledgerAfterAward = await rankingLedger(page, rankingId, playerIds)

    for (const name of PLAYERS) {
      const award = expectedAward(name, plan, groupA, groupB)
      expect(ledgerAfterAward.histories[name]).toEqual([
        {
          competition_name: COMPETITION,
          ...award,
        },
      ])

      const before = rankingRow(rankingBaseline, playerIds[name])
      const after = rankingRow(ledgerAfterAward.standings, playerIds[name])
      expect(after.points).toBe(before.points + award.points)
      expect(after.events_count).toBe(before.events_count + 1)
    }

    const withdrawnAward = ledgerAfterAward.histories[a1][0]
    expect(withdrawnAward.result_label).toBe('Fase de grupos')
    expect(withdrawnAward.points).toBe(2)
    expect(withdrawnAward.position).toBe(7)
    expect(withdrawnAward.position_range_end).toBe(8)
    console.error(
      `C7 observación: el retirado ${a1} recibe ${withdrawnAward.points} puntos de fase de grupos, posición ${withdrawnAward.position}-${withdrawnAward.position_range_end}.`,
    )

    const participantIds = new Set(PLAYERS.map((name) => playerIds[name]))
    for (const row of rankingBaseline) {
      if (participantIds.has(row.player_id)) {
        continue
      }

      expect(rankingRow(ledgerAfterAward.standings, row.player_id)).toMatchObject({
        points: row.points,
        events_count: row.events_count,
      })
    }
  })

  await phase('cierre', async () => {
    await backToTournament(page, TOURNAMENT)
    const dialog = await openCloseTournamentDialog(page)
    await expect(dialog.getByText(`Campeón: ${plan.final.winner}`)).toBeVisible()
    await expect(dialog.getByText(`Subcampeón: ${plan.final.loser}`)).toBeVisible()
    await expect(dialog.getByText(`3.º puesto: ${plan.third.winner}`)).toBeVisible()
    await confirmCloseTournament(dialog)
    await expectTournamentClosed(page)

    const results = page.locator('article').filter({ hasText: COMPETITION })
    await expect(results).toContainText(`Campeón: ${plan.final.winner}`)
    await expect(results).toContainText(`Subcampeón: ${plan.final.loser}`)
    await expect(results).toContainText(`3.º puesto: ${plan.third.winner}`)

    const afterClose = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(afterClose.tournament_status).toBe('finished')
    expect(afterClose.standings).toEqual(classification)

    const ledgerAfterClose = await rankingLedger(page, rankingId, playerIds)
    expect(ledgerAfterClose).toEqual(ledgerAfterAward)
  })

  await phase('persistencia', async () => {
    await openCompetitionByName(page, COMPETITION)
    await openSection(page, /Fase de grupos/)
    await openGroup(page, GROUP_A)
    await page.reload()
    await expect(page.getByRole('heading', { name: new RegExp(GROUP_A) })).toBeVisible()
    await expectWithdrawnUi(page, a1)
    await expectStanding(page, a3, { position: 1, won: 3, lost: 0, status: 'Clasifica' })
    await expectStanding(page, a4, { position: 2, won: 2, lost: 1, status: 'Clasifica' })
    await expectStanding(page, a2, { position: 3, won: 0, lost: 3, status: 'Eliminado' })
    await expectStanding(page, a1, { position: 4, won: 1, lost: 2, status: 'No clasifica' })

    await revealGroupMatches(page, [
      [a1, a2],
      [a1, a3],
      [a1, a4],
      [a3, a2],
      [a3, a4],
      [a4, a2],
    ])
    await expect(matchCard(page, a1, a2)).toContainText(`Ganador: ${a1}`)
    await expect(matchCard(page, a1, a3)).toContainText(`Ganador: ${a3}`)
    await expect(matchCard(page, a1, a4)).toContainText(`Ganador: ${a4}`)
    await expect(matchCard(page, a3, a2)).toContainText(`Ganador: ${a3}`)
    await expect(matchCard(page, a3, a4)).toContainText(`Ganador: ${a3}`)
    await expect(matchCard(page, a4, a2)).toContainText(`Ganador: ${a4}`)

    const players = await readGroupPlayers(page, groupAId)
    expect(players.find((player) => player.display_name === a1)).toMatchObject({
      status: 'withdrawn',
      status_reason: 'injury',
      status_notes: NOTES,
    })

    const games = await readCompetitionGames(page, competitionId)
    const groupAGames = games.filter((game) => game.group_id === groupAId)
    expect(sportingGame(findGame(groupAGames, a1, a2))).toEqual(finishedBefore)
    expect(findGame(groupAGames, a1, a3).winner).toBe(a3)
    assertPartialSetWonBy(findGame(groupAGames, a1, a3), a1)
    expect(findGame(groupAGames, a1, a4).sets).toHaveLength(0)
    expect(findGame(groupAGames, a1, a4).winner).toBe(a4)

    await backToCompetition(page, COMPETITION)
    await openGroup(page, GROUP_B)
    await page.reload()
    await expect(page.getByRole('heading', { name: new RegExp(GROUP_B) })).toBeVisible()
    await expectStanding(page, b1, { position: 1, won: 3, lost: 0, status: 'Clasifica' })
    await expectStanding(page, b2, { position: 2, won: 2, lost: 1, status: 'Clasifica' })
    await expectStanding(page, b3, { position: 3, won: 1, lost: 2, status: 'Eliminado' })
    await expectStanding(page, b4, { position: 4, won: 0, lost: 3, status: 'Eliminado' })
    await revealMatch(page, b1, b2)
    await revealMatch(page, b3, b4)
    await expect(matchCard(page, b1, b2)).toContainText(`Ganador: ${b1}`)
    await expect(matchCard(page, b3, b4)).toContainText(`Ganador: ${b3}`)

    const afterReload = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(afterReload.tournament_status).toBe('finished')
    expect(afterReload.standings).toEqual(classification)
    expect(await rankingLedger(page, rankingId, playerIds)).toEqual(ledgerAfterAward)
  })

  await finish()

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})
