import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { expectCompetitionStructure } from '../support/competitionStructure.js'
import {
  expectedClassification,
  planFromSemifinals,
  PLAYERS,
} from '../support/directKnockout.js'
import { readFinalStandings } from '../support/finalStandings.js'
import { expect, test } from '../support/fixture.js'
import {
  closeRecordedBracketResult,
  openBracketResult,
  openScopedResult,
  saveStraightSets,
} from '../support/resultsUi.js'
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
  matchupLabel,
  openSection,
  podiumCard,
  resultDialog,
  summaryValue,
  thirdPlaceBlock,
} from '../support/ui.js'

const TOURNAMENT = 'S2 Singles'
const COMPETITION = 'Singles S2'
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
  await expectNoGroupOrigin(article)
}

async function playThirdPlace(page, match) {
  const block = thirdPlaceBlock(page)
  await expect(block).toContainText(match.winner)
  await expect(block).toContainText(match.loser)
  await expectNoGroupOrigin(block)
  await openScopedResult(block)

  const dialog = resultDialog(page)
  await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()
  await saveStraightSets(dialog, match.winner)
  await closeRecordedBracketResult(dialog)
  await expect(page.getByText(`Ganador: ${match.winner}`).first()).toBeVisible()
}

function expectClassification(rows, plan) {
  expect(rows).toHaveLength(4)
  expect(rows).toEqual(expectedClassification(plan))
  expect(rows.some((row) => row.source === 'group_stage' || row.source === 'not_in_draw')).toBe(false)
}

// Pendiente: con menos de 2 inscriptos, eliminación directa reutiliza
// «Se requieren al menos 2 jugadores inscriptos para generar grupos.»
// No se corrige en esta etapa.

test('S2: singles con eliminación directa', async ({ page, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const { phase, finish } = createPhaseTimer('S2')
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
    expect(catalog.names).not.toContain('S1 Singles')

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
      thirdPlace: 'playoff',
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

    for (const player of PLAYERS) {
      const row = await findSinglesPlayerRow(dialog, player)
      await expect(row).toContainText('Sin categoría')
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
    await page.getByRole('button', { name: 'Pendientes', exact: true }).click()
    await expect(page.getByText('No hay resultados para ese filtro.')).toBeVisible()
    await expectNoGroupStage(page)
    await expect(page.getByText('Lista para generar llave', { exact: true })).toBeVisible()
    await expectNoPersistedGroups(0)
  })

  await phase('llave', async () => {
    await openSection(page, /Llave eliminatoria/)
    await expect(
      page.getByText('Esta competencia es de eliminación directa. La llave se generará con los 4 jugadores inscriptos.'),
    ).toBeVisible()
    await openBracketGeneration(page, COMPETITION)
    await expect(page.getByText('La llave se genera directamente con los jugadores inscriptos.')).toBeVisible()
    await generateBracket(page)
    await expect(summaryValue(page, 'Tamaño')).toHaveText('4')
    await expect(summaryValue(page, 'Pases directos')).toHaveText('0')
    await expect(summaryValue(page, 'Ronda inicial')).toHaveText('Semifinal')
    await expect(summaryValue(page, 'Partidos')).toHaveText('2')
    await expect(page.getByRole('heading', { name: 'Semifinal', exact: true }).first()).toBeVisible()
    await expect(page.getByText('Clasifican por grupo')).toHaveCount(0)
    await expect(page.getByText('BYE')).toHaveCount(0)
    await expect(page.getByText(GROUP_ORIGIN)).toHaveCount(0)
    await expectNoGroupOrigin(page.locator('body'))

    const pairs = await readSemifinalPairs(page)
    expect(pairs).toHaveLength(2)
    plan = planFromSemifinals(pairs)

    const seen = pairs.flat()
    expect(new Set(seen).size).toBe(4)
    for (const player of PLAYERS) {
      expect(seen).toContain(player)
      await expect(page.getByText(player, { exact: true }).first()).toBeVisible()
    }

    for (const match of plan.semifinals) {
      const article = bracketArticle(page, match.winner, match.loser)
      await expect(article).toHaveCount(1)
      await expectNoGroupOrigin(article)
    }

    await expectNoPersistedGroups(2)
    console.error(`S2 llave: ${JSON.stringify(plan.semifinals)}`)
    await test.info().attach('llave.json', {
      body: JSON.stringify(plan, null, 2),
      contentType: 'application/json',
    })
  })

  await phase('semifinales', async () => {
    const first = plan.semifinals[0]
    const second = plan.semifinals[1]
    const firstArticle = bracketArticle(page, first.winner, first.loser)
    await expect(firstArticle).toHaveCount(1)
    await expectNoGroupOrigin(firstArticle)
    await openBracketResult(firstArticle)

    const dialog = resultDialog(page)
    await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()
    const firstLabel = await matchupLabel(dialog)
    await saveStraightSets(dialog, first.winner)
    await expect(dialog.getByText('Resultado registrado correctamente.')).toBeVisible()
    await expect(dialog.getByText(/ vs /).first()).not.toHaveText(firstLabel)
    const secondLabel = await matchupLabel(dialog)
    expect(secondLabel).toContain(second.winner)
    expect(secondLabel).toContain(second.loser)
    await saveStraightSets(dialog, second.winner)
    await expect(dialog.getByText('Todos los partidos de esta ronda están cargados.')).toBeVisible()
    await closeRecordedBracketResult(dialog)

    await expect(firstArticle).toContainText(`Ganador: ${first.winner}`)
    await expect(bracketArticle(page, second.winner, second.loser)).toContainText(`Ganador: ${second.winner}`)
    await expect(page.getByRole('button', { name: 'Generar siguiente ronda' })).toBeVisible()
    await expect(page.getByText(GROUP_ORIGIN)).toHaveCount(0)
    await expectNoPersistedGroups(2)
  })

  await phase('final y tercer puesto', async () => {
    await generateNextRound(page)
    await expect(page.getByText('Partido por tercer puesto', { exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Final', exact: true }).first()).toBeVisible()

    const third = thirdPlaceBlock(page)
    await expect(third).toContainText(plan.third.winner)
    await expect(third).toContainText(plan.third.loser)
    await expectNoGroupOrigin(third)

    const finalArticle = bracketArticle(page, plan.final.winner, plan.final.loser)
    await expect(finalArticle).toHaveCount(1)
    await expectNoGroupOrigin(finalArticle)
    await expect(page.getByText(GROUP_ORIGIN)).toHaveCount(0)

    await openScopedResult(third)
    const dialog = resultDialog(page)
    await saveStraightSets(dialog, plan.third.winner)
    await expect(dialog.getByText('Resultado registrado correctamente.')).toBeVisible()
    const finalLabel = await matchupLabel(dialog)
    expect(finalLabel).toContain(plan.final.winner)
    expect(finalLabel).toContain(plan.final.loser)
    await saveStraightSets(dialog, plan.final.winner)
    await expect(dialog.getByText('Todos los partidos de la llave están cargados.')).toBeVisible()
    await closeRecordedBracketResult(dialog)
    await expect(page.getByText(`Ganador: ${plan.third.winner}`).first()).toBeVisible()
    await expect(finalArticle).toContainText(`Ganador: ${plan.final.winner}`)

    const champion = podiumCard(page, 'Campeón')
    await expect(champion).toContainText(plan.final.winner)
    await expectNoGroupOrigin(champion)
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.loser)
    await expectNoGroupOrigin(podiumCard(page, 'Subcampeón'))
    await expect(podiumCard(page, '3.º puesto')).toContainText(plan.third.winner)
    await expectNoGroupOrigin(podiumCard(page, '3.º puesto'))
    await expect(podiumCard(page, '4.º puesto')).toContainText(plan.third.loser)
    await expectNoGroupOrigin(podiumCard(page, '4.º puesto'))
    await expectNoPersistedGroups(4)
  })

  await phase('clasificación final', async () => {
    await backToCompetitionDetail(page, COMPETITION)
    await expect(page.getByText('Finalizada', { exact: true })).toBeVisible()
    await expect(page.locator('article').filter({ hasText: '🏆 Campeón' })).toContainText(plan.final.winner)
    await expect(page.locator('article').filter({ hasText: 'Subcampeón' })).toContainText(plan.final.loser)
    await expect(page.locator('article').filter({ hasText: '🥉 3.º puesto' })).toContainText(plan.third.winner)
    await expect(page.locator('article').filter({ hasText: '4.º puesto' })).toContainText(plan.third.loser)
    await expectNoGroupStage(page)
    await expect(page.getByText(GROUP_ORIGIN)).toHaveCount(0)

    beforeClose = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(beforeClose.tournament_status).toBe('draft')
    expectClassification(beforeClose.standings, plan)
    await expectNoPersistedGroups(4)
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
    expectClassification(afterClose.standings, plan)
    expect(afterClose.standings).toEqual(beforeClose.standings)
    await expectNoPersistedGroups(4)

    const catalog = await listTournaments()
    expect(catalog.names).toContain(TOURNAMENT)
    expect(catalog.names).not.toContain('S1 Singles')
  })

  await finish()

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})
