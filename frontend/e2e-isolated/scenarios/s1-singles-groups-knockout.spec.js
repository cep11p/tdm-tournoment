import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { readFinalStandings } from '../support/finalStandings.js'
import { expect, test } from '../support/fixture.js'
import {
  betterPlayer,
  isSamePair,
  knockoutPlan,
  PLAYERS,
  rankGroup,
} from '../support/groupRanking.js'
import { lockedOpeningTally } from '../support/recordSet.js'
import {
  closeRecordedBracketResult,
  closeRecordedGroupResult,
  openBracketResult,
  openFirstGroupResult,
  openScopedResult,
  saveSplitDecider,
  saveSplitOpening,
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
  confirmGenerateGroups,
  confirmCloseTournament,
  confirmSinglesRegistration,
  createTournament,
  fillCompetitionForm,
  findSinglesPlayerRow,
  generateBracket,
  expectTournamentClosed,
  generateNextRound,
  markAllPresent,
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

const TOURNAMENT = 'S1 Singles'
const COMPETITION = 'Singles S1'
const LOCATION = DEFAULT_LOCATION

async function readGroupNames(page) {
  const names = []

  for (const name of PLAYERS) {
    if ((await page.getByRole('cell', { name: new RegExp(name) }).count()) > 0) {
      names.push(name)
    }
  }

  return names
}

async function playCurrentGroupMatch(page, ranked, { split }) {
  const dialog = resultDialog(page)
  const label = await matchupLabel(dialog)
  const [left, right] = label.split(' vs ').map((name) => name.trim())
  const winner = betterPlayer(left, right, ranked)
  const useSplit = split && isSamePair(left, right, [ranked.first, ranked.second])

  await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()

  if (useSplit) {
    await saveSplitOpening(dialog, winner)
    await expect(dialog.getByText(label, { exact: true })).toBeVisible()
    await expect(dialog.getByText('Este partido ya tiene resultado')).toHaveCount(0)
    await expect(dialog.locator('[data-score-input]').nth(0)).toBeDisabled()
    await expect(dialog.locator('[data-score-input]').nth(4)).toBeEnabled()

    const tally = await lockedOpeningTally(dialog)
    expect(tally.leftSets).toBe(1)
    expect(tally.rightSets).toBe(1)

    await saveSplitDecider(dialog, winner)
    return { label, split: true }
  }

  await saveStraightSets(dialog, winner)
  return { label, split: false }
}

async function playGroup(page, { split }) {
  await expect(page.getByRole('columnheader', { name: 'Participante' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Generar todos contra todos' })).toHaveCount(0)
  await expect(page.getByText('Mesa del grupo')).toHaveCount(0)

  const names = await readGroupNames(page)
  expect(names).toHaveLength(3)
  const ranked = rankGroup(names)
  let sawSplit = false

  await openFirstGroupResult(page)

  for (let played = 0; played < 3; played += 1) {
    const dialog = resultDialog(page)
    await expect(dialog).toBeVisible()
    const current = await playCurrentGroupMatch(page, ranked, { split })
    sawSplit = sawSplit || current.split

    if (played < 2) {
      await expect(dialog.getByText(/ vs /).first()).not.toHaveText(current.label)
    } else {
      await expect(dialog.getByText('Resultado registrado correctamente.')).toBeVisible()
      await expect(dialog.getByText('Este partido ya tiene resultado')).toBeVisible()
      await closeRecordedGroupResult(dialog)
    }
  }

  await expect(page.getByText('Todos los partidos finalizados')).toBeVisible()
  await expect(page.getByText('Desempate')).toHaveCount(0)
  await expectStanding(page, ranked.first, { position: 1, won: 2, lost: 0, status: 'Clasifica' })
  await expectStanding(page, ranked.second, { position: 2, won: 1, lost: 1, status: 'Clasifica' })
  await expectStanding(page, ranked.third, { position: 3, won: 0, lost: 2, status: 'Eliminado' })

  if (split) {
    expect(sawSplit).toBe(true)
    await expect(page.getByText(/Detalle: (?:11-5, 5-11, 11-5|5-11, 11-5, 5-11)/)).toHaveCount(1)
    await expect(page.getByText(/Detalle: (?:11-5, 11-5|5-11, 5-11)/)).toHaveCount(2)
  }

  return ranked
}

async function playBracketMatch(page, match) {
  const article = bracketArticle(page, match.winner, match.loser)
  await expect(article).toHaveCount(1)
  await expectOrigins(article, match.origins)
  await openBracketResult(article)

  const dialog = resultDialog(page)
  await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()
  await saveStraightSets(dialog, match.winner)
  await closeRecordedBracketResult(dialog)
  await expect(article).toContainText(`Ganador: ${match.winner}`)
  await expectOrigins(article, match.origins)
}

async function playThirdPlace(page, match) {
  const block = thirdPlaceBlock(page)
  await expectOrigins(block, match.origins)
  await openScopedResult(block)

  const dialog = resultDialog(page)
  await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()
  await saveStraightSets(dialog, match.winner)
  await closeRecordedBracketResult(dialog)
  await expect(page.getByText(`Ganador: ${match.winner}`).first()).toBeVisible()
}

function expectClassification(rows, plan) {
  expect(rows).toHaveLength(6)
  expect(rows.slice(0, 4)).toEqual([
    { display_name: plan.final.winner, position: 1, position_range_end: 1, source: 'final' },
    { display_name: plan.final.loser, position: 2, position_range_end: 2, source: 'final' },
    { display_name: plan.third.winner, position: 3, position_range_end: 3, source: 'third_place_playoff' },
    { display_name: plan.third.loser, position: 4, position_range_end: 4, source: 'third_place_playoff' },
  ])

  const tied = [...rows.slice(4)].sort((left, right) =>
    left.display_name.localeCompare(right.display_name, 'es'),
  )

  expect(tied).toEqual(
    [...plan.eliminated]
      .sort((left, right) => left.localeCompare(right, 'es'))
      .map((display_name) => ({
        display_name,
        position: 5,
        position_range_end: 6,
        source: 'group_stage',
      })),
  )
}

test('S1: singles con grupos y eliminatoria', async ({ page, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const { phase, finish } = createPhaseTimer('S1')
  const date = executionDate()
  let plan = null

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

    const row = competitionRow(page, COMPETITION)
    await expect(row).toContainText('Sin grupos')
    await openCompetitionByName(page, COMPETITION)
    await expect(page.getByText('Libre · Individual')).toBeVisible()
    await expect(page.getByText('Sin grupos', { exact: true })).toBeVisible()
  })

  await phase('inscripción', async () => {
    const dialog = await openSinglesRegistration(page, COMPETITION)

    for (const player of PLAYERS) {
      const row = await findSinglesPlayerRow(dialog, player)
      await expect(row).toContainText('Sin categoría')
      await row.getByRole('checkbox').check()
    }

    await expect(dialog.getByText('6 seleccionados')).toBeVisible()
    await confirmSinglesRegistration(dialog)

    for (const player of PLAYERS) {
      await expect(page.getByText(player, { exact: true })).toBeVisible()
    }
  })

  await phase('check-in', async () => {
    await backToCompetition(page, COMPETITION)
    await openSection(page, /Check-in/)
    await markAllPresent(page)
    await expect(page.getByText('Presente', { exact: true })).toHaveCount(6)
    await page.getByRole('button', { name: 'Pendientes', exact: true }).click()
    await expect(page.getByText('No hay resultados para ese filtro.')).toBeVisible()
  })

  await phase('grupos', async () => {
    const dialog = await openGenerateGroupsDialog(page)
    await expect(dialog.getByRole('spinbutton', { name: 'Cantidad de grupos' })).toHaveValue('2')
    await expect(dialog.getByText('6 jugadores · 2 grupos')).toBeVisible()
    await expect(dialog.getByText('Distribución estimada: 3 y 3 jugadores')).toBeVisible()
    await confirmGenerateGroups(dialog)

    for (const groupName of ['Grupo A', 'Grupo B']) {
      const row = page.getByRole('row').filter({ hasText: groupName })
      await expect(row.getByRole('cell').nth(1)).toHaveText('3')
      await expect(row.getByRole('cell').nth(2)).toHaveText('0/3')
    }
  })

  const groups = {}

  await phase('partidos de grupo', async () => {
    for (const [groupName, split] of [
      ['Grupo A', true],
      ['Grupo B', false],
    ]) {
      await page.getByRole('row').filter({ hasText: groupName }).getByRole('link', { name: 'Ver partidos' }).click()
      await expect(page.getByRole('heading', { name: new RegExp(groupName) })).toBeVisible()
      groups[groupName] = await playGroup(page, { split })
      await backToCompetition(page, COMPETITION)
    }

    console.error(`S1 composición: ${JSON.stringify(groups)}`)
    await test.info().attach('grupos.json', {
      body: JSON.stringify(groups, null, 2),
      contentType: 'application/json',
    })

    await openSection(page, /Fase de grupos/)
    await expect(page.getByText('Posiciones definidas')).toHaveCount(2)
    await expect(page.getByText('Desempate')).toHaveCount(0)
    await expect(page.getByText('Lista para generar llave', { exact: true })).toBeVisible()
  })

  plan = knockoutPlan(groups['Grupo A'], groups['Grupo B'])

  await phase('llave', async () => {
    await openBracketGeneration(page, COMPETITION)
    await generateBracket(page)
    await expect(summaryValue(page, 'Tamaño')).toHaveText('4')
    await expect(summaryValue(page, 'Pases directos')).toHaveText('0')
    await expect(summaryValue(page, 'Ronda inicial')).toHaveText('Semifinal')
    await expect(summaryValue(page, 'Partidos')).toHaveText('2')
    await expect(page.getByRole('heading', { name: 'Semifinal', exact: true }).first()).toBeVisible()

    for (const match of plan.semifinals) {
      await expectOrigins(bracketArticle(page, match.winner, match.loser), match.origins)
    }

    for (const name of plan.eliminated) {
      await expect(page.getByText(name, { exact: true })).toHaveCount(0)
    }
  })

  await phase('semifinales', async () => {
    const first = plan.semifinals[0]
    const second = plan.semifinals[1]
    const firstArticle = bracketArticle(page, first.winner, first.loser)
    await expect(firstArticle).toHaveCount(1)
    await expectOrigins(firstArticle, first.origins)
    await openBracketResult(firstArticle)

    const dialog = resultDialog(page)
    await expect(dialog.getByText(`${first.winner} vs ${first.loser}`).or(dialog.getByText(`${first.loser} vs ${first.winner}`))).toBeVisible()
    await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()

    await dialog.getByRole('button', { name: 'Cancelar' }).click()
    await expect(dialog).toBeHidden()
    await openBracketResult(firstArticle)
    await expect(dialog).toBeVisible()

    const firstLabel = await matchupLabel(dialog)
    await saveSplitOpening(dialog, first.winner)
    await expect(dialog.getByText(firstLabel, { exact: true })).toBeVisible()
    await expect(dialog.getByText('Este partido ya tiene resultado')).toHaveCount(0)
    await expect(dialog.locator('[data-score-input]').nth(0)).toBeDisabled()
    await saveSplitDecider(dialog, first.winner)
    await expect(dialog.getByText('Resultado registrado correctamente.')).toBeVisible()
    await expect(dialog.getByText(/ vs /).first()).not.toHaveText(firstLabel)
    const secondLabel = await matchupLabel(dialog)
    expect(secondLabel).toContain(second.winner)
    expect(secondLabel).toContain(second.loser)
    await expect(dialog.locator('[data-score-input]').nth(0)).toHaveValue('')
    await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()

    await dialog.locator('[data-score-input]').nth(0).fill('11')
    await dialog.getByRole('button', { name: 'Guardar resultado' }).click()
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText(secondLabel, { exact: true })).toBeVisible()
    await expect(dialog.getByText('Completá ambos puntajes del set 1.')).toBeVisible()
    await dialog.locator('[data-score-input]').nth(0).fill('')

    await saveStraightSets(dialog, second.winner)
    await expect(dialog.getByText('Resultado registrado correctamente.')).toBeVisible()
    await expect(dialog.getByText('Todos los partidos de esta ronda están cargados.')).toBeVisible()
    await expect(dialog.getByText('Este partido ya tiene resultado')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Final', exact: true })).toHaveCount(0)
    await expect(page.getByText('Partido por tercer puesto', { exact: true })).toHaveCount(0)
    await closeRecordedBracketResult(dialog)

    await expect(firstArticle).toContainText(`Ganador: ${first.winner}`)
    await expectOrigins(firstArticle, first.origins)
    await expect(bracketArticle(page, second.winner, second.loser)).toContainText(`Ganador: ${second.winner}`)
    await expectOrigins(bracketArticle(page, second.winner, second.loser), second.origins)
    await expect(page.getByRole('button', { name: 'Generar siguiente ronda' })).toBeVisible()
  })

  await phase('final y tercer puesto', async () => {
    await generateNextRound(page)
    await expect(page.getByText('Partido por tercer puesto', { exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Final', exact: true }).first()).toBeVisible()
    await expectOrigins(thirdPlaceBlock(page), plan.third.origins)
    await expectOrigins(bracketArticle(page, plan.final.winner, plan.final.loser), plan.final.origins)

    const block = thirdPlaceBlock(page)
    await openScopedResult(block)
    const dialog = resultDialog(page)
    await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()
    await saveStraightSets(dialog, plan.third.winner)
    await expect(dialog.getByText('Resultado registrado correctamente.')).toBeVisible()
    const finalLabel = await matchupLabel(dialog)
    expect(finalLabel).toContain(plan.final.winner)
    expect(finalLabel).toContain(plan.final.loser)
    await expect(dialog.locator('[data-score-input]').nth(0)).toHaveValue('')
    await saveStraightSets(dialog, plan.final.winner)
    await expect(dialog.getByText('Todos los partidos de la llave están cargados.')).toBeVisible()
    await closeRecordedBracketResult(dialog)
    await expect(page.getByText(`Ganador: ${plan.third.winner}`).first()).toBeVisible()
    await expect(bracketArticle(page, plan.final.winner, plan.final.loser)).toContainText(
      `Ganador: ${plan.final.winner}`,
    )

    const champion = podiumCard(page, 'Campeón')
    await expect(champion).toContainText(plan.final.winner)
    await expect(champion).toContainText(plan.final.origins[plan.final.winner])
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.loser)
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.origins[plan.final.loser])
    await expect(podiumCard(page, '3.º puesto')).toContainText(plan.third.winner)
    await expect(podiumCard(page, '3.º puesto')).toContainText(plan.third.origins[plan.third.winner])
    await expect(podiumCard(page, '4.º puesto')).toContainText(plan.third.loser)
    await expect(podiumCard(page, '4.º puesto')).toContainText(plan.third.origins[plan.third.loser])
  })

  await phase('clasificación final', async () => {
    await backToCompetitionDetail(page, COMPETITION)
    await expect(page.getByText('Finalizada', { exact: true })).toBeVisible()
    await expect(page.locator('article').filter({ hasText: '🏆 Campeón' })).toContainText(plan.final.winner)
    await expect(page.locator('article').filter({ hasText: 'Subcampeón' })).toContainText(plan.final.loser)
    await expect(page.locator('article').filter({ hasText: '🥉 3.º puesto' })).toContainText(plan.third.winner)
    await expect(page.locator('article').filter({ hasText: '4.º puesto' })).toContainText(plan.third.loser)

    const beforeClose = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(beforeClose.tournament_status).toBe('draft')
    expectClassification(beforeClose.standings, plan)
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
  })

  await finish()

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})
