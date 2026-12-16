import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { apiRequest, collectionData } from '../support/apiSession.js'
import { readCompetitionIsolationState } from '../support/competitionIsolationState.js'
import { expectCompetitionStructure } from '../support/competitionStructure.js'
import { DEMO_NAMES } from '../support/demoCatalog.js'
import { planFromSemifinals, PLAYERS } from '../support/directKnockout.js'
import { readFinalStandings } from '../support/finalStandings.js'
import { expect, test } from '../support/fixture.js'
import { closeRecordedBracketResult, openBracketResult, saveStraightSets } from '../support/resultsUi.js'
import {
  backToCompetition,
  backToCompetitionDetail,
  backToTournament,
  competitionRow,
  openCompetitionByName,
  openTournamentByName,
  tournamentRow,
} from '../support/navigation.js'
import { listTournaments } from '../support/reset.js'
import { loginAsRole } from '../support/roleAuth.js'
import { createPhaseTimer } from '../support/timing.js'
import {
  confirmCloseTournament,
  confirmSinglesRegistration,
  createTournament,
  expectTournamentClosed,
  fillCompetitionBasics,
  fillCompetitionRules,
  findSinglesPlayerRow,
  generateBracket,
  generateNextRound,
  markAllPresent,
  openBracketGeneration,
  openCloseTournamentDialog,
  openCreateCompetitionDialog,
  openSinglesRegistration,
  saveCompetition,
} from '../support/tournamentFlow.js'
import {
  bracketArticle,
  DEFAULT_LOCATION,
  executionDate,
  openSection,
  podiumCard,
  resultDialog,
  summaryValue,
} from '../support/ui.js'
import { rankingsSnapshot } from '../support/persistence.js'

const TOURNAMENT = 'C3 Singles'
const COMPETITION = 'Singles C3'
const LOCATION = DEFAULT_LOCATION
const CORRECTION_REASON = 'Corrección E2E de la final con cambio de ganador'
const REJECT_REASON = 'Intento E2E de corrección que debe rechazarse'
const GROUP_ORIGIN = /\d\.º · /

function compareNames(left, right) {
  return left.localeCompare(right, 'es', { sensitivity: 'base' })
}

function samePlayers(left, right) {
  return [...left].sort(compareNames).join('|') === [...right].sort(compareNames).join('|')
}

function bracketGames(state) {
  return state.games.filter((game) => game.stage === 'bracket')
}

function sportingGame(game) {
  return {
    id: game.id,
    round: game.round,
    bracket_purpose: game.bracket_purpose,
    entry1: game.entry1,
    entry2: game.entry2,
    winner: game.winner,
    status: game.status,
    sets: game.sets,
    sets_count: game.sets_count,
  }
}

function setsOf(game) {
  return [...(game.sets ?? [])]
    .sort((left, right) => left.set_number - right.set_number)
    .map((set) => ({
      set_number: set.set_number,
      player1_score: set.player1_score,
      player2_score: set.player2_score,
    }))
}

function invertedSets(game) {
  return setsOf(game).map((set) => ({
    player1_score: set.player2_score,
    player2_score: set.player1_score,
  }))
}

function expectedStandings(champion, runnerUp, semifinalists) {
  return [
    { display_name: champion, position: 1, position_range_end: 1, source: 'final' },
    { display_name: runnerUp, position: 2, position_range_end: 2, source: 'final' },
    ...[...semifinalists].sort(compareNames).map((display_name) => ({
      display_name,
      position: 3,
      position_range_end: 4,
      source: 'semifinal',
    })),
  ]
}

function playerIdsByName(state) {
  const ids = {}

  for (const member of state.members) {
    ids[member.display_name] = member.player_id
  }

  for (const name of PLAYERS) {
    if (!ids[name]) {
      throw new Error(`Falta el jugador ${name} en la competencia ${COMPETITION}.`)
    }
  }

  return ids
}

function standingOf(rows, playerId) {
  return rows.find((row) => Number(row.player_id) === Number(playerId)) ?? null
}

function baselineOf(rows, playerId) {
  const row = standingOf(rows, playerId)

  return {
    points: row ? Number(row.points) : 0,
    events_count: row ? Number(row.events_count) : 0,
  }
}

function competitionTransactions(history) {
  return (history.transactions ?? []).filter((row) => row.competition_name === COMPETITION)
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

async function rankingLedger(page, rankingId, playerIds) {
  const histories = {}

  for (const name of PLAYERS) {
    const history = await rankingHistory(page, rankingId, playerIds[name])
    histories[name] = {
      summary: history.summary,
      transactions: competitionTransactions(history).map((row) => ({
        competition_name: row.competition_name,
        result_label: row.result_label,
        position: row.position,
        points: row.points,
      })),
    }
  }

  return {
    standings: await rankingStandings(page, rankingId),
    histories,
  }
}

function expectCompetitionAward(history, { resultLabel, points, position }) {
  const rows = history.transactions
  expect(rows).toHaveLength(1)
  expect(rows[0].result_label).toBe(resultLabel)
  expect(rows[0].points).toBe(points)
  expect(rows[0].position).toBe(position)
}

async function expectNoGroupOrigin(scope) {
  await expect(scope).not.toContainText(GROUP_ORIGIN)
}

async function expectNoGroupStage(page) {
  await expect(page.getByRole('button', { name: /Fase de grupos/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Generar grupos' })).toHaveCount(0)
}

async function readSemifinalPairs(page) {
  const articles = page.locator('article')
  const count = await articles.count()
  const pairs = []

  for (let index = 0; index < count; index += 1) {
    const text = await articles.nth(index).innerText()
    const present = PLAYERS.filter((name) => text.includes(name))

    if (present.length === 2) {
      pairs.push(present)
    }
  }

  return pairs
}

async function playBracketMatch(page, match) {
  const article = bracketArticle(page, match.winner, match.loser)
  await expect(article).toHaveCount(1)
  await expect(article).toContainText(match.winner)
  await expect(article).toContainText(match.loser)
  await expectNoGroupOrigin(article)
  await openBracketResult(article)

  const dialog = resultDialog(page)
  await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()
  await saveStraightSets(dialog, match.winner)
  await closeRecordedBracketResult(dialog)
  await expect(article).toContainText(`Ganador: ${match.winner}`)
}

async function openGameDetail(page, left, right) {
  const article = bracketArticle(page, left, right)
  await expect(article).toHaveCount(1)
  const details = article.locator('details')
  const summary = details.locator('summary').filter({ hasText: 'Detalle' })

  if ((await details.getAttribute('open')) === null) {
    await summary.click()
  }

  await article.getByRole('link', { name: 'Ver detalle' }).click()
  await expect(page.getByRole('button', { name: 'Corregir resultado' })).toBeVisible()
}

async function backToCompetitionFromGame(page) {
  const crumbs = page.getByRole('navigation', { name: 'breadcrumb' })
  const named = crumbs.getByRole('link', { name: COMPETITION, exact: true })

  if ((await named.count()) === 1) {
    await named.click()
  } else {
    await crumbs.locator('a[href^="/competitions/"]').first().click()
  }

  await expect(page.getByRole('heading', { name: COMPETITION, exact: true })).toBeVisible()
}

async function openBracketFromCompetition(page) {
  await openSection(page, /Llave eliminatoria/)
  await page.getByRole('link', { name: 'Ver llave', exact: true }).click()
  await expect(page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${COMPETITION}`) })).toBeVisible()
}

async function expectPodium(page, champion, runnerUp) {
  await expect(podiumCard(page, 'Campeón')).toContainText(champion)
  await expect(podiumCard(page, 'Subcampeón')).toContainText(runnerUp)
  await expect(page.getByText('Partido por tercer puesto', { exact: true })).toHaveCount(0)
}

async function expectCompetitionPodium(page, champion, runnerUp) {
  await expect(page.getByText('Finalizada', { exact: true })).toBeVisible()
  await expect(page.locator('article').filter({ hasText: '🏆 Campeón' })).toContainText(champion)
  await expect(page.locator('article').filter({ hasText: 'Subcampeón' })).toContainText(runnerUp)
}

async function correctFinalFromUi(page, inverted) {
  await page.getByRole('button', { name: 'Corregir resultado' }).click()
  const dialog = page.getByRole('dialog', { name: 'Corregir resultado' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Si la siguiente ronda y/o el partido por tercer puesto ya fueron generados')).toBeVisible()

  const inputs = dialog.locator('input[type="number"]')
  await expect(inputs).toHaveCount(inverted.length * 2)

  for (let index = 0; index < inverted.length; index += 1) {
    await inputs.nth(index * 2).fill(String(inverted[index].player1_score))
    await inputs.nth(index * 2 + 1).fill(String(inverted[index].player2_score))
  }

  await dialog.locator('#correction-reason').fill(CORRECTION_REASON)
  await dialog.getByRole('checkbox', { name: /reemplazará el resultado completo/ }).check()

  const corrected = page.waitForResponse((response) => {
    if (response.request().method() !== 'POST') {
      return false
    }

    try {
      return /\/api\/v1\/games\/\d+\/corrections$/.test(new URL(response.url()).pathname)
    } catch {
      return false
    }
  })

  await dialog.getByRole('button', { name: 'Confirmar corrección' }).click()
  expect((await corrected).status()).toBe(200)
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Resultado corregido correctamente.')).toBeVisible()
}

async function rejectCorrection(page, game, sets) {
  return apiRequest(page, {
    method: 'POST',
    path: `/games/${game.id}/corrections`,
    data: {
      reason: REJECT_REASON,
      sets,
    },
    expectedStatus: 422,
  })
}

async function expectCorrectionReason(page, gameId) {
  const listed = await apiRequest(page, {
    path: `/audit-logs?action=game.result_corrected&game_id=${gameId}`,
    expectedStatus: 200,
  })
  const rows = collectionData(listed.body).filter((row) => row.action === 'game.result_corrected')
  expect(rows.length).toBeGreaterThan(0)

  const detail = await apiRequest(page, {
    path: `/audit-logs/${rows[0].id}`,
    expectedStatus: 200,
  })
  const body = detail.body?.data ?? detail.body
  expect(body.reason).toBe(CORRECTION_REASON)
  expect(body.summary?.winner_changed).toBe(true)
}

test('C3: corrección de una final con cambio de ganador', async ({ page, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const { phase, finish } = createPhaseTimer('C3')
  const date = executionDate()
  let plan = null
  let playerIds = null
  let singlesRankingId = null
  let doublesRankingId = null
  let rankingBaseline = null
  let doublesBaseline = null
  let originalFinalSets = null
  let invertedFinalSets = null
  let originalChampion = null
  let originalRunnerUp = null
  let correctedChampion = null
  let correctedRunnerUp = null
  let semifinalists = null
  let semifinalsBefore = null
  let afterCorrectionStandings = null
  let afterCorrectionLedger = null
  let afterCorrectionGames = null
  let eventsAfterAward = null

  await phase('sesión', async () => {
    const profile = await loginAsRole(page, 'admin')
    expect(profile?.capabilities?.table_allocation_enabled).toBe(false)
    expect(profile.permissions).toContain('matches.correct_result')
    await page.getByRole('navigation').getByRole('link', { name: 'Torneos', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()

    const rankings = await rankingsSnapshot(page)
    const singles = rankings.find((item) => item.name === DEMO_NAMES.singlesRanking)
    const doubles = rankings.find((item) => item.name === DEMO_NAMES.doublesRanking)
    expect(singles?.id).toBeTruthy()
    expect(doubles?.id).toBeTruthy()
    singlesRankingId = singles.id
    doublesRankingId = doubles.id
    doublesBaseline = await rankingStandings(page, doublesRankingId)
  })

  await phase('torneo', async () => {
    await createTournament(page, { name: TOURNAMENT, location: LOCATION, date })

    const row = tournamentRow(page, TOURNAMENT)
    await expect(row).toContainText('Borrador')
    await expect(row).toContainText(date)
    await expect(row).toContainText(LOCATION)

    const catalog = await listTournaments()
    expect(catalog.database).toBe('tdm_e2e')
    expect(catalog.names).toContain(TOURNAMENT)
    expect(catalog.names).toContain(DEMO_NAMES.activeTournament)

    await openTournamentByName(page, TOURNAMENT)
  })

  await phase('competencia', async () => {
    const dialog = await openCreateCompetitionDialog(page)
    await fillCompetitionBasics(dialog, { name: COMPETITION, category: 'Libre', type: 'singles' })
    await dialog.locator('#competition-format').selectOption('knockout_direct')
    await fillCompetitionRules(dialog, {
      format: 'knockout_direct',
      pointsPerSet: '11',
      thirdPlace: 'none',
      bestOf: { knockoutStage: '3', semifinal: '3', final: '3' },
    })
    await saveCompetition(dialog)

    const row = competitionRow(page, COMPETITION)
    await expect(row).toContainText('Eliminación directa')
    await openCompetitionByName(page, COMPETITION)
    await expect(page.getByText('Libre · Individual')).toBeVisible()
    await expectNoGroupStage(page)
  })

  await phase('inscripción', async () => {
    const dialog = await openSinglesRegistration(page, COMPETITION)

    for (const player of PLAYERS) {
      const row = await findSinglesPlayerRow(dialog, player)
      await row.getByRole('checkbox').check()
    }

    await expect(dialog.getByText('4 seleccionados')).toBeVisible()
    await confirmSinglesRegistration(dialog)

    for (const player of PLAYERS) {
      await expect(page.getByText(player, { exact: true })).toBeVisible()
    }
  })

  await phase('check-in', async () => {
    await backToCompetition(page, COMPETITION)
    await openSection(page, /Check-in/)
    await markAllPresent(page)
    await expect(page.getByText('Presente', { exact: true })).toHaveCount(4)
    await expect(page.getByText('Lista para generar llave', { exact: true })).toBeVisible()
  })

  await phase('llave', async () => {
    await openSection(page, /Llave eliminatoria/)
    await openBracketGeneration(page, COMPETITION)
    await generateBracket(page)
    await expect(summaryValue(page, 'Tamaño')).toHaveText('4')
    await expect(summaryValue(page, 'Pases directos')).toHaveText('0')
    await expect(page.getByRole('heading', { name: 'Semifinal', exact: true }).first()).toBeVisible()

    const pairs = await readSemifinalPairs(page)
    expect(pairs).toHaveLength(2)
    plan = planFromSemifinals(pairs)
    originalChampion = plan.final.winner
    originalRunnerUp = plan.final.loser
    correctedChampion = originalRunnerUp
    correctedRunnerUp = originalChampion
    semifinalists = plan.semifinals.map((match) => match.loser)

    for (const match of plan.semifinals) {
      await expect(bracketArticle(page, match.winner, match.loser)).toHaveCount(1)
    }

    await expectCompetitionStructure(TOURNAMENT, COMPETITION, {
      format: 'knockout_direct',
      groups: 0,
      bracketGames: 2,
    })
  })

  await phase('semifinales', async () => {
    for (const match of plan.semifinals) {
      await playBracketMatch(page, match)
    }

    await expect(page.getByRole('button', { name: 'Generar siguiente ronda' })).toBeVisible()
    await generateNextRound(page)
    await expect(page.getByRole('heading', { name: 'Final', exact: true }).first()).toBeVisible()
    await expect(page.getByText('Partido por tercer puesto', { exact: true })).toHaveCount(0)

    const afterSemifinals = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    playerIds = playerIdsByName(afterSemifinals)
    rankingBaseline = await rankingStandings(page, singlesRankingId)
    semifinalsBefore = bracketGames(afterSemifinals)
      .filter((game) => game.round === 'Semifinal')
      .map(sportingGame)
    expect(semifinalsBefore).toHaveLength(2)
    expect(afterSemifinals.standings).toEqual([])
    expect(afterSemifinals.competition.third_place_mode).toBe('none')
  })

  await phase('final', async () => {
    const beforeFinal = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    const pendingFinal = bracketGames(beforeFinal).find((game) => game.round === 'Final')
    expect(pendingFinal.status).toBe('pending')
    expect(samePlayers([pendingFinal.entry1, pendingFinal.entry2], [plan.final.winner, plan.final.loser])).toBe(true)

    rankingBaseline = await rankingStandings(page, singlesRankingId)

    await playBracketMatch(page, plan.final)
    await expectPodium(page, originalChampion, originalRunnerUp)
  })

  await phase('estado previo', async () => {
    await backToCompetitionDetail(page, COMPETITION)
    await expectCompetitionPodium(page, originalChampion, originalRunnerUp)

    const isolation = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    expect(isolation.competition.status_code).toBe('completed')
    expect(isolation.tournament.status).not.toBe('finished')
    expect(isolation.tournament.closed_at).toBeNull()

    const finalGame = bracketGames(isolation).find((game) => game.round === 'Final')
    expect(finalGame.status).toBe('finished')
    expect(finalGame.winner).toBe(originalChampion)
    expect(finalGame.sets_count).toBe(2)
    originalFinalSets = setsOf(finalGame)
    invertedFinalSets = invertedSets(finalGame)
    expect(invertedFinalSets).not.toEqual(originalFinalSets.map(({ player1_score, player2_score }) => ({
      player1_score,
      player2_score,
    })))

    const standings = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(standings.tournament_status).toBe('draft')
    expect(standings.standings).toEqual(expectedStandings(originalChampion, originalRunnerUp, semifinalists))
    expect(isolation.standings).toEqual(expectedStandings(originalChampion, originalRunnerUp, semifinalists))

    const ledger = await rankingLedger(page, singlesRankingId, playerIds)
    expectCompetitionAward(ledger.histories[originalChampion], {
      resultLabel: 'Campeón',
      points: 100,
      position: 1,
    })
    expectCompetitionAward(ledger.histories[originalRunnerUp], {
      resultLabel: 'Subcampeón',
      points: 70,
      position: 2,
    })

    for (const name of semifinalists) {
      expectCompetitionAward(ledger.histories[name], {
        resultLabel: 'Semifinal',
        points: 45,
        position: 3,
      })
    }

    eventsAfterAward = {}

    for (const name of PLAYERS) {
      const before = baselineOf(rankingBaseline, playerIds[name])
      const after = baselineOf(ledger.standings, playerIds[name])
      const awarded =
        name === originalChampion ? 100 : name === originalRunnerUp ? 70 : 45

      expect(after.points).toBe(before.points + awarded)
      expect(after.events_count).toBe(before.events_count + 1)
      eventsAfterAward[name] = after.events_count
    }

    expect(await rankingStandings(page, doublesRankingId)).toEqual(doublesBaseline)
  })

  await phase('corrección', async () => {
    await openBracketFromCompetition(page)
    await openGameDetail(page, originalChampion, originalRunnerUp)
    await expect(page.getByText(`Ganador: ${originalChampion}`)).toBeVisible()

    await correctFinalFromUi(page, invertedFinalSets)
    await expect(page.getByText(`Ganador: ${correctedChampion}`)).toBeVisible()
    await expect(page.getByText('Estado: Finalizado')).toBeVisible()

    const isolation = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    const finalGame = bracketGames(isolation).find((game) => game.round === 'Final')
    expect(finalGame.winner).toBe(correctedChampion)
    expect(finalGame.status).toBe('finished')
    expect(setsOf(finalGame).map(({ player1_score, player2_score }) => ({ player1_score, player2_score }))).toEqual(
      invertedFinalSets,
    )
    expect(setsOf(finalGame).map(({ player1_score, player2_score }) => ({ player1_score, player2_score }))).not.toEqual(
      originalFinalSets.map(({ player1_score, player2_score }) => ({ player1_score, player2_score })),
    )

    const semifinalsAfter = bracketGames(isolation)
      .filter((game) => game.round === 'Semifinal')
      .map(sportingGame)
    expect(semifinalsAfter).toEqual(semifinalsBefore)

    await expectCorrectionReason(page, finalGame.id)
  })

  await phase('clasificación y ranking', async () => {
    await backToCompetitionFromGame(page)
    await expectCompetitionPodium(page, correctedChampion, correctedRunnerUp)

    const isolation = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    expect(isolation.competition.status_code).toBe('completed')
    expect(isolation.tournament.status).not.toBe('finished')

    afterCorrectionStandings = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(afterCorrectionStandings.tournament_status).toBe('draft')
    expect(afterCorrectionStandings.standings).toEqual(
      expectedStandings(correctedChampion, correctedRunnerUp, semifinalists),
    )
    expect(isolation.standings).toEqual(expectedStandings(correctedChampion, correctedRunnerUp, semifinalists))

    afterCorrectionLedger = await rankingLedger(page, singlesRankingId, playerIds)
    expectCompetitionAward(afterCorrectionLedger.histories[correctedChampion], {
      resultLabel: 'Campeón',
      points: 100,
      position: 1,
    })
    expectCompetitionAward(afterCorrectionLedger.histories[correctedRunnerUp], {
      resultLabel: 'Subcampeón',
      points: 70,
      position: 2,
    })

    for (const name of semifinalists) {
      expectCompetitionAward(afterCorrectionLedger.histories[name], {
        resultLabel: 'Semifinal',
        points: 45,
        position: 3,
      })
    }

    for (const name of PLAYERS) {
      const before = baselineOf(rankingBaseline, playerIds[name])
      const after = baselineOf(afterCorrectionLedger.standings, playerIds[name])
      const awarded =
        name === correctedChampion ? 100 : name === correctedRunnerUp ? 70 : 45

      expect(after.points).toBe(before.points + awarded)
      expect(after.events_count).toBe(eventsAfterAward[name])
      expect(afterCorrectionLedger.histories[name].summary.events_count).toBe(eventsAfterAward[name])
    }

    expect(await rankingStandings(page, doublesRankingId)).toEqual(doublesBaseline)

    afterCorrectionGames = bracketGames(isolation).map(sportingGame)

    await openBracketFromCompetition(page)
    await expectPodium(page, correctedChampion, correctedRunnerUp)
    const finalArticle = bracketArticle(page, correctedChampion, correctedRunnerUp)
    await expect(finalArticle).toContainText(`Ganador: ${correctedChampion}`)
  })

  await phase('rechazo de semifinal', async () => {
    const isolation = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    const semifinal = bracketGames(isolation).find((game) => game.round === 'Semifinal')
    const beforeStandings = await readFinalStandings(TOURNAMENT, COMPETITION)
    const beforeLedger = await rankingLedger(page, singlesRankingId, playerIds)
    const beforeDoubles = await rankingStandings(page, doublesRankingId)
    const beforeGames = bracketGames(isolation).map(sportingGame)

    const rejected = await rejectCorrection(page, semifinal, invertedSets(semifinal))
    expect(rejected.body?.errors?.competition?.[0]).toBe(
      'No se puede corregir el resultado porque la competencia ya tiene una final terminada.',
    )

    const after = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    expect(bracketGames(after).map(sportingGame)).toEqual(beforeGames)
    expect((await readFinalStandings(TOURNAMENT, COMPETITION)).standings).toEqual(beforeStandings.standings)
    expect(await rankingLedger(page, singlesRankingId, playerIds)).toEqual(beforeLedger)
    expect(await rankingStandings(page, doublesRankingId)).toEqual(beforeDoubles)
  })

  await phase('persistencia', async () => {
    await page.reload()
    await expect(page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${COMPETITION}`) })).toBeVisible()
    await expectPodium(page, correctedChampion, correctedRunnerUp)
    await expect(bracketArticle(page, correctedChampion, correctedRunnerUp)).toContainText(
      `Ganador: ${correctedChampion}`,
    )

    await openGameDetail(page, correctedChampion, correctedRunnerUp)
    await expect(page.getByText(`Ganador: ${correctedChampion}`)).toBeVisible()
    await expect(page.getByText('Estado: Finalizado')).toBeVisible()

    const isolation = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    expect(bracketGames(isolation).map(sportingGame)).toEqual(afterCorrectionGames)
    expect((await readFinalStandings(TOURNAMENT, COMPETITION)).standings).toEqual(afterCorrectionStandings.standings)
    expect(await rankingLedger(page, singlesRankingId, playerIds)).toEqual(afterCorrectionLedger)
    expect(await rankingStandings(page, doublesRankingId)).toEqual(doublesBaseline)
  })

  await phase('cierre', async () => {
    await backToCompetitionFromGame(page)
    await backToTournament(page, TOURNAMENT)
    const dialog = await openCloseTournamentDialog(page)
    await expect(dialog.getByText(`Campeón: ${correctedChampion}`, { exact: true })).toBeVisible()
    await expect(dialog.getByText(`Subcampeón: ${correctedRunnerUp}`, { exact: true })).toBeVisible()
    await expect(dialog.getByText(`Campeón: ${originalChampion}`, { exact: true })).toHaveCount(0)
    await confirmCloseTournament(dialog)
    await expectTournamentClosed(page)

    const results = page.locator('article').filter({ hasText: COMPETITION })
    await expect(results).toContainText(`Campeón: ${correctedChampion}`)
    await expect(results).toContainText(`Subcampeón: ${correctedRunnerUp}`)

    const afterClose = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(afterClose.tournament_status).toBe('finished')
    expect(afterClose.standings).toEqual(afterCorrectionStandings.standings)

    const closedLedger = await rankingLedger(page, singlesRankingId, playerIds)
    expect(closedLedger).toEqual(afterCorrectionLedger)

    for (const name of PLAYERS) {
      expect(closedLedger.histories[name].transactions).toHaveLength(1)
      expect(baselineOf(closedLedger.standings, playerIds[name]).events_count).toBe(eventsAfterAward[name])
    }

    expect(await rankingStandings(page, doublesRankingId)).toEqual(doublesBaseline)
  })

  await phase('rechazo con torneo cerrado', async () => {
    const isolation = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    const finalGame = bracketGames(isolation).find((game) => game.round === 'Final')
    const beforeStandings = await readFinalStandings(TOURNAMENT, COMPETITION)
    const beforeLedger = await rankingLedger(page, singlesRankingId, playerIds)
    const beforeDoubles = await rankingStandings(page, doublesRankingId)
    const beforeGames = bracketGames(isolation).map(sportingGame)

    const rejected = await rejectCorrection(page, finalGame, invertedSets(finalGame))
    expect(rejected.body?.errors?.tournament?.[0]).toBe(
      'No se pueden realizar modificaciones deportivas porque el torneo está finalizado.',
    )

    const after = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    expect(after.tournament.status).toBe('finished')
    expect(bracketGames(after).map(sportingGame)).toEqual(beforeGames)
    expect((await readFinalStandings(TOURNAMENT, COMPETITION)).standings).toEqual(beforeStandings.standings)
    expect(await rankingLedger(page, singlesRankingId, playerIds)).toEqual(beforeLedger)
    expect(await rankingStandings(page, doublesRankingId)).toEqual(beforeDoubles)
  })

  await phase('estado definitivo', async () => {
    await page.reload()
    await expectTournamentClosed(page)
    const results = page.locator('article').filter({ hasText: COMPETITION })
    await expect(results).toContainText(`Campeón: ${correctedChampion}`)
    await expect(results).toContainText(`Subcampeón: ${correctedRunnerUp}`)

    const afterReload = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(afterReload.tournament_status).toBe('finished')
    expect(afterReload.standings).toEqual(afterCorrectionStandings.standings)
    expect(await rankingLedger(page, singlesRankingId, playerIds)).toEqual(afterCorrectionLedger)
    expect(await rankingStandings(page, doublesRankingId)).toEqual(doublesBaseline)

    const isolation = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    const finalGame = bracketGames(isolation).find((game) => game.round === 'Final')
    expect(finalGame.winner).toBe(correctedChampion)
    expect(setsOf(finalGame).map(({ player1_score, player2_score }) => ({ player1_score, player2_score }))).toEqual(
      invertedFinalSets,
    )
    expect(
      bracketGames(isolation)
        .filter((game) => game.round === 'Semifinal')
        .map(sportingGame),
    ).toEqual(semifinalsBefore)

    const catalog = await listTournaments()
    expect(catalog.names).toContain(TOURNAMENT)
  })

  await finish()

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})
