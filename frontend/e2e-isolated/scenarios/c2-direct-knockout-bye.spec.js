import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { readCompetitionIsolationState } from '../support/competitionIsolationState.js'
import { expectCompetitionStructure } from '../support/competitionStructure.js'
import {
  BYE_PLAYERS,
  expectedByeClassification,
  planFromThreePlayerBracket,
  seedOrderFromEntries,
} from '../support/directKnockout.js'
import { readFinalStandings } from '../support/finalStandings.js'
import { expect, test } from '../support/fixture.js'
import { closeRecordedBracketResult, openBracketResult, saveStraightSets } from '../support/resultsUi.js'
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
import { listTournaments } from '../support/reset.js'
import { createPhaseTimer } from '../support/timing.js'
import {
  confirmCloseTournament,
  confirmSinglesRegistration,
  createTournament,
  fillCompetitionBasics,
  fillCompetitionRules,
  findSinglesPlayerRow,
  generateBracket,
  expectTournamentClosed,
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

const TOURNAMENT = 'C2 Singles BYE'
const COMPETITION = 'Singles C2'
const LOCATION = DEFAULT_LOCATION
const GROUP_ORIGIN = /\d\.º · /

async function expectNoGroupOrigin(scope) {
  await expect(scope).not.toContainText(GROUP_ORIGIN)
  await expect(scope).not.toContainText('Grupo A')
  await expect(scope).not.toContainText('Grupo B')
}

async function expectNoGroupStage(page) {
  await expect(page.getByRole('button', { name: /Fase de grupos/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Generar grupos' })).toHaveCount(0)
  await expect(page.getByText('Fase de grupos')).toHaveCount(0)
  await expect(page.getByText('Grupo A', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Grupo B', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Ver partidos' })).toHaveCount(0)
  await expect(page.getByText('Mesa del grupo')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Mesas en juego', exact: true })).toHaveCount(0)
}

async function expectNoPersistedGroups(bracketGamesCount) {
  await expectCompetitionStructure(TOURNAMENT, COMPETITION, {
    format: 'knockout_direct',
    groups: 0,
    entries: 0,
    groupGames: 0,
    origins: 0,
    bracketGames: bracketGamesCount,
  })
}

function byeArticle(page, beneficiary) {
  return page.locator('article').filter({ hasText: 'Pase directo' }).filter({ hasText: beneficiary })
}

function bracketGames(state) {
  return state.games.filter((game) => game.stage === 'bracket')
}

function samePlayers(left, right) {
  return [...left].sort((a, b) => a.localeCompare(b, 'es')).join('|') === [...right].sort((a, b) => a.localeCompare(b, 'es')).join('|')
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
  await expect(dialog.getByText('Resultado registrado correctamente.')).toBeVisible()
  await expect(dialog.getByText('Pase directo')).toHaveCount(0)
  await closeRecordedBracketResult(dialog)
  await expect(article).toContainText(`Ganador: ${match.winner}`)
  await expectNoGroupOrigin(article)
}

function classificationRows(rows) {
  return rows.map((row) => ({
    display_name: row.display_name,
    position: row.position,
    ...(row.position <= 2 ? { source: row.source } : {}),
  }))
}

function expectByeClassification(rows, plan) {
  expect(rows).toHaveLength(3)
  expect(classificationRows(rows)).toEqual(expectedByeClassification(plan))
  expect(rows.find((row) => row.display_name === plan.third)?.position).toBe(3)
  expect(rows.some((row) => row.source === 'group_stage' || row.source === 'not_in_draw')).toBe(false)
  expect(new Set(rows.map((row) => row.display_name)).size).toBe(3)
}

async function expectByeState(page, plan) {
  await expect(summaryValue(page, 'Tamaño')).toHaveText('4')
  await expect(summaryValue(page, 'Pases directos')).toHaveText('1')
  await expect(page.locator('article').filter({ hasText: 'Pase directo' })).toHaveCount(1)

  const bye = byeArticle(page, plan.byeBeneficiary)
  await expect(bye).toHaveCount(1)
  await expect(bye).toContainText(plan.byeBeneficiary)
  await expect(bye).toContainText('Pase directo (BYE)')
  await expect(bye).toContainText('Avance automático')
  await expect(bye).toContainText(`Ganador: ${plan.byeBeneficiary}`)
  await expect(bye.locator('..').getByRole('button', { name: 'Cargar resultado' })).toHaveCount(0)
  await expectNoGroupOrigin(bye)

  for (const opponent of plan.opponents) {
    await expect(bye).not.toContainText(opponent)
  }
}

async function expectPersistedBye(state, plan, { remainingStatus, remainingWinner = null, remainingSets = 0 }) {
  expect(state.competition.format).toBe('knockout_direct')
  expect(state.competition.third_place_mode).toBe('none')
  expect(state.competition.semifinal_best_of).toBe(3)
  expect(state.competition.final_best_of).toBe(3)

  const games = bracketGames(state)
  const byes = games.filter((game) => game.is_bye)
  expect(byes).toHaveLength(1)
  expect(byes[0].entry1).toBe(plan.byeBeneficiary)
  expect(byes[0].entry2).toBeNull()
  expect(byes[0].winner).toBe(plan.byeBeneficiary)
  expect(byes[0].status).toBe('finished')
  expect(byes[0].best_of).toBeNull()
  expect(byes[0].sets_to_win).toBeNull()
  expect(byes[0].sets).toEqual([])
  expect(byes[0].sets_count).toBe(0)
  expect(byes[0].round).toBe('Semifinal')
  expect(byes[0].bracket_round).toBe(1)

  const remaining = games.filter((game) => !game.is_bye && game.round === 'Semifinal')
  expect(remaining).toHaveLength(1)
  expect(samePlayers([remaining[0].entry1, remaining[0].entry2], plan.opponents)).toBe(true)
  expect(remaining[0].status).toBe(remainingStatus)
  expect(remaining[0].winner).toBe(remainingWinner)
  expect(remaining[0].best_of).toBe(3)
  expect(remaining[0].sets_to_win).toBe(2)
  expect(remaining[0].sets_count).toBe(remainingSets)
  expect(games.some((game) => game.bracket_purpose === 'third_place')).toBe(false)
}

test('C2: eliminación directa con pase directo', async ({ page, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const { phase, finish } = createPhaseTimer('C2')
  const date = executionDate()
  let plan = null
  let beforeClose = null

  await phase('sesión', async () => {
    const profile = await loginAsOrganizer(page)
    expect(profile?.capabilities?.table_allocation_enabled).toBe(false)
  })

  await phase('torneo', async () => {
    await createTournament(page, { name: TOURNAMENT, location: LOCATION, date })

    const row = tournamentRow(page, TOURNAMENT)
    await expect(row).toContainText('Borrador')
    await expect(row).toContainText(date)
    await expect(row).toContainText(LOCATION)
    await expect(page.getByRole('link', { name: 'Mesas en juego', exact: true })).toHaveCount(0)

    const catalog = await listTournaments()
    expect(catalog.database).toBe('tdm_e2e')
    expect(catalog.names).toContain(TOURNAMENT)
    expect(catalog.names).toContain('Torneo Demo TDM')
    expect(catalog.names).not.toContain('S2 Singles')

    await openTournamentByName(page, TOURNAMENT)
  })

  await phase('competencia', async () => {
    const dialog = await openCreateCompetitionDialog(page)
    await fillCompetitionBasics(dialog, { name: COMPETITION, category: 'Libre', type: 'singles' })
    await dialog.locator('#competition-format').selectOption('knockout_direct')
    await expect(
      dialog.getByText(
        'En eliminación directa, todos los inscriptos pasan directamente a la llave. No se generan grupos ni tablas de posiciones.',
      ),
    ).toBeVisible()
    await expect(dialog.locator('#competition-qualified-per-group')).toHaveCount(0)
    await expect(dialog.locator('#competition-group-stage-best-of')).toHaveCount(0)
    await fillCompetitionRules(dialog, {
      format: 'knockout_direct',
      pointsPerSet: '11',
      thirdPlace: 'none',
      bestOf: { knockoutStage: '3', semifinal: '3', final: '3' },
    })
    await saveCompetition(dialog)

    const row = competitionRow(page, COMPETITION)
    await expect(row).toContainText('Eliminación directa')
    await expect(row).toContainText('Esperando inscriptos')
    await openCompetitionByName(page, COMPETITION)
    await expect(page.getByText('Libre · Individual')).toBeVisible()
    await expect(page.getByText('Esperando inscriptos', { exact: true })).toBeVisible()
    await expect(page.getByText('No hay partidos generados')).toBeVisible()
    await expectNoGroupStage(page)
    await expectNoPersistedGroups(0)
  })

  await phase('inscripción', async () => {
    const dialog = await openSinglesRegistration(page, COMPETITION)

    for (const player of BYE_PLAYERS) {
      const row = await findSinglesPlayerRow(dialog, player)
      await expect(row).toContainText('Sin categoría')
      await row.getByRole('checkbox').check()
    }

    await expect(dialog.getByText('3 seleccionados')).toBeVisible()
    await confirmSinglesRegistration(dialog)

    for (const player of BYE_PLAYERS) {
      await expect(page.getByText(player, { exact: true })).toBeVisible()
    }
  })

  await phase('check-in', async () => {
    await backToCompetition(page, COMPETITION)
    await openSection(page, /Check-in/)
    await markAllPresent(page)
    await expect(page.getByText('Presente', { exact: true })).toHaveCount(3)
    await page.getByRole('button', { name: 'Pendientes', exact: true }).click()
    await expect(page.getByText('No hay resultados para ese filtro.')).toBeVisible()
    await expectNoGroupStage(page)
    await expect(page.getByText('Lista para generar llave', { exact: true })).toBeVisible()
    await expectNoPersistedGroups(0)
  })

  await phase('llave', async () => {
    await openSection(page, /Llave eliminatoria/)
    await expect(
      page.getByText('Esta competencia es de eliminación directa. La llave se generará con los 3 jugadores inscriptos.'),
    ).toBeVisible()
    await openBracketGeneration(page, COMPETITION)
    await expect(page.getByText('La llave se genera directamente con los jugadores inscriptos.')).toBeVisible()
    await generateBracket(page)

    const afterBracket = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    const seeds = seedOrderFromEntries(afterBracket.entries)
    expect([...seeds].sort((left, right) => left.localeCompare(right, 'es'))).toEqual(
      [...BYE_PLAYERS].sort((left, right) => left.localeCompare(right, 'es')),
    )
    plan = planFromThreePlayerBracket(seeds)

    await expect(summaryValue(page, 'Ronda inicial')).toHaveText('Semifinal')
    await expect(summaryValue(page, 'Partidos')).toHaveText('2')
    await expect(page.getByRole('heading', { name: 'Semifinal', exact: true }).first()).toBeVisible()
    await expect(page.getByText('Clasifican por grupo')).toHaveCount(0)
    await expect(page.getByText(GROUP_ORIGIN)).toHaveCount(0)
    await expectNoGroupOrigin(page.locator('body'))
    await expectByeState(page, plan)

    const remaining = bracketArticle(page, plan.opponents[0], plan.opponents[1])
    await expect(remaining).toHaveCount(1)
    await expect(remaining).toContainText(plan.opponents[0])
    await expect(remaining).toContainText(plan.opponents[1])
    await expect(remaining).not.toContainText(plan.byeBeneficiary)
    await expect(remaining.locator('..').getByRole('button', { name: 'Cargar resultado' })).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Cargar resultado' })).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Generar siguiente ronda' })).toHaveCount(0)
    await expectNoGroupOrigin(remaining)

    for (const player of BYE_PLAYERS) {
      await expect(page.getByText(player, { exact: true }).first()).toBeVisible()
    }

    await expectPersistedBye(afterBracket, plan, { remainingStatus: 'pending' })
    expect(afterBracket.standings).toEqual([])
    await expectNoPersistedGroups(2)
    await test.info().attach('llave.json', {
      body: JSON.stringify(plan, null, 2),
      contentType: 'application/json',
    })
  })

  await phase('semifinal', async () => {
    await playBracketMatch(page, plan.semifinal)

    await expect(page.getByRole('button', { name: 'Generar siguiente ronda' })).toBeVisible()
    await expect(page.getByText(GROUP_ORIGIN)).toHaveCount(0)
    await expectByeState(page, plan)

    const afterSemifinal = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    await expectPersistedBye(afterSemifinal, plan, {
      remainingStatus: 'finished',
      remainingWinner: plan.semifinal.winner,
      remainingSets: 2,
    })
    await expectNoPersistedGroups(2)
  })

  await phase('final', async () => {
    await generateNextRound(page)
    await expect(page.getByRole('heading', { name: 'Final', exact: true }).first()).toBeVisible()
    await expect(page.getByText('Partido por tercer puesto', { exact: true })).toHaveCount(0)

    const finalArticle = bracketArticle(page, plan.final.winner, plan.final.loser)
    await expect(finalArticle).toHaveCount(1)
    await expect(finalArticle).toContainText(plan.byeBeneficiary)
    await expect(finalArticle).toContainText(plan.semifinal.winner)
    await expect(finalArticle).not.toContainText(plan.third)
    await expect(finalArticle.locator('..').getByRole('button', { name: 'Cargar resultado' })).toHaveCount(1)
    await expectNoGroupOrigin(finalArticle)
    await expect(page.getByText(GROUP_ORIGIN)).toHaveCount(0)
    await expectByeState(page, plan)

    const afterFinalGenerated = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    const generated = bracketGames(afterFinalGenerated)
    expect(generated).toHaveLength(3)
    const finalGame = generated.find((game) => game.round === 'Final')
    expect(finalGame).toBeTruthy()
    expect(samePlayers([finalGame.entry1, finalGame.entry2], [plan.byeBeneficiary, plan.semifinal.winner])).toBe(true)
    expect(finalGame.status).toBe('pending')
    expect(finalGame.best_of).toBe(3)
    expect(finalGame.sets_to_win).toBe(2)
    expect(generated.some((game) => game.bracket_purpose === 'third_place')).toBe(false)
    await expectPersistedBye(afterFinalGenerated, plan, {
      remainingStatus: 'finished',
      remainingWinner: plan.semifinal.winner,
      remainingSets: 2,
    })
    await expectNoPersistedGroups(3)

    await playBracketMatch(page, plan.final)

    const champion = podiumCard(page, 'Campeón')
    await expect(champion).toContainText(plan.final.winner)
    await expectNoGroupOrigin(champion)
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.loser)
    await expectNoGroupOrigin(podiumCard(page, 'Subcampeón'))
    await expectNoPersistedGroups(3)
  })

  await phase('clasificación final', async () => {
    await backToCompetitionDetail(page, COMPETITION)
    await expect(page.getByText('Finalizada', { exact: true })).toBeVisible()
    await expect(page.locator('article').filter({ hasText: '🏆 Campeón' })).toContainText(plan.final.winner)
    await expect(page.locator('article').filter({ hasText: 'Subcampeón' })).toContainText(plan.final.loser)
    await expectNoGroupStage(page)
    await expect(page.getByText(GROUP_ORIGIN)).toHaveCount(0)

    beforeClose = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(beforeClose.tournament_status).toBe('draft')
    expectByeClassification(beforeClose.standings, plan)
    await expectNoPersistedGroups(3)

    const isolation = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    expectByeClassification(isolation.standings, plan)
    expect(isolation.standings).toHaveLength(3)
    expect(bracketGames(isolation).some((game) => game.bracket_purpose === 'third_place')).toBe(false)
  })

  await phase('persistencia', async () => {
    await page.reload()
    await expect(page.getByRole('heading', { name: COMPETITION, exact: true })).toBeVisible()
    await expect(page.getByText('Finalizada', { exact: true })).toBeVisible()
    await expect(page.locator('article').filter({ hasText: '🏆 Campeón' })).toContainText(plan.final.winner)
    await expect(page.locator('article').filter({ hasText: 'Subcampeón' })).toContainText(plan.final.loser)

    await openSection(page, /Llave eliminatoria/)
    await page.getByRole('link', { name: 'Ver llave', exact: true }).click()
    await expect(page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${COMPETITION}`) })).toBeVisible()
    await expectByeState(page, plan)
    await expect(podiumCard(page, 'Campeón')).toContainText(plan.final.winner)
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.loser)
    await expect(page.getByText('Partido por tercer puesto', { exact: true })).toHaveCount(0)

    const afterReload = await readFinalStandings(TOURNAMENT, COMPETITION)
    expectByeClassification(afterReload.standings, plan)
    expect(afterReload.standings).toEqual(beforeClose.standings)

    const isolation = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    await expectPersistedBye(isolation, plan, {
      remainingStatus: 'finished',
      remainingWinner: plan.semifinal.winner,
      remainingSets: 2,
    })
    const finalGame = bracketGames(isolation).find((game) => game.round === 'Final')
    expect(finalGame.status).toBe('finished')
    expect(finalGame.winner).toBe(plan.final.winner)
    expect(finalGame.sets_count).toBe(2)
    expect(samePlayers([finalGame.entry1, finalGame.entry2], [plan.byeBeneficiary, plan.semifinal.winner])).toBe(true)
  })

  await phase('cierre', async () => {
    await backToCompetitionDetail(page, COMPETITION)
    await backToTournament(page, TOURNAMENT)
    const dialog = await openCloseTournamentDialog(page)
    await expect(dialog.getByText(`Campeón: ${plan.final.winner}`)).toBeVisible()
    await expect(dialog.getByText(`Subcampeón: ${plan.final.loser}`)).toBeVisible()
    await confirmCloseTournament(dialog)
    await expectTournamentClosed(page)

    const results = page.locator('article').filter({ hasText: COMPETITION })
    await expect(results).toContainText(`Campeón: ${plan.final.winner}`)
    await expect(results).toContainText(`Subcampeón: ${plan.final.loser}`)

    const afterClose = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(afterClose.tournament_status).toBe('finished')
    expectByeClassification(afterClose.standings, plan)
    expect(afterClose.standings).toEqual(beforeClose.standings)
    await expectNoPersistedGroups(3)

    await page.reload()
    await expectTournamentClosed(page)
    const afterCloseReload = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(afterCloseReload.tournament_status).toBe('finished')
    expect(afterCloseReload.standings).toEqual(beforeClose.standings)

    const catalog = await listTournaments()
    expect(catalog.names).toContain(TOURNAMENT)
    expect(catalog.names).not.toContain('S2 Singles')
  })

  await finish()

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})
