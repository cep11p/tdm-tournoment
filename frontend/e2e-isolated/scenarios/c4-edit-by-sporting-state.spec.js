import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { apiRequest, collectionData } from '../support/apiSession.js'
import {
  readCompetitionIsolationState,
  sportingState,
} from '../support/competitionIsolationState.js'
import { expectCompetitionStructure } from '../support/competitionStructure.js'
import { uniqueMatch } from '../support/demoCatalog.js'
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
  openCompetitionByName,
  openTournamentByName,
  tournamentRow,
} from '../support/navigation.js'
import {
  assertUnchanged,
  structureSnapshot,
  tournamentSnapshot,
} from '../support/persistence.js'
import { listTournaments } from '../support/reset.js'
import { loginAsRole } from '../support/roleAuth.js'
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
  thirdPlaceBlock,
} from '../support/ui.js'

const TOURNAMENT_CREATED = 'C4 Edición'
const TOURNAMENT_EDITED = 'C4 Edición actualizada'
const TOURNAMENT_CLOSED = 'C4 Edición cerrada'
const COMPETITION_CREATED = 'Singles C4'
const COMPETITION_EDITED = 'Singles C4 editada'
const COMPETITION_DESCRIPTIVE = 'Singles C4 descriptiva'
const LOCATION_CREATED = DEFAULT_LOCATION
const LOCATION_EDITED = 'Sede C4'
const LOCATION_CLOSED = 'Sede C4 cerrada'
const END_DATE_CLOSED = '2026-12-20'
const STRUCTURE_LOCK_MESSAGE =
  'No se puede modificar la estructura de la competencia porque ya tiene partidos iniciados o finalizados.'
const TOURNAMENT_LOCK_MESSAGE =
  'No se pueden realizar modificaciones deportivas porque el torneo está finalizado.'
const GROUP_ORIGIN = /\d\.º · /
const REVIEW_DIR = '/home/charss/tdm-review/c4-category-lock-ui'
const START_DATE_REVIEW_DIR = '/home/charss/tdm-review/c4-start-date-lock-ui'
const START_DATE_ACTIVITY_MESSAGE =
  'No se puede modificar la fecha de inicio porque ya hay partidos iniciados o finalizados.'
const START_DATE_CLOSED_MESSAGE =
  'No se puede modificar la fecha de inicio de un torneo finalizado.'

async function captureReview(page, name) {
  await mkdir(REVIEW_DIR, { recursive: true })
  await page.screenshot({ path: join(REVIEW_DIR, `${name}.png`), fullPage: true })
}

async function captureStartDate(page, name) {
  await mkdir(START_DATE_REVIEW_DIR, { recursive: true })
  await page.screenshot({ path: join(START_DATE_REVIEW_DIR, `${name}.png`), fullPage: true })
}

async function tournamentByName(page, name) {
  const response = await apiRequest(page, { path: '/tournaments', expectedStatus: 200 })
  return uniqueMatch(collectionData(response.body), (item) => item.name === name, `el torneo ${name}`)
}

async function competitionByName(page, tournamentId, name) {
  const response = await apiRequest(page, {
    path: `/tournaments/${tournamentId}/competitions`,
    expectedStatus: 200,
  })
  return uniqueMatch(
    collectionData(response.body),
    (item) => item.name === name && Number(item.tournament_id) === Number(tournamentId),
    `la competencia ${name}`,
  )
}

async function competitionDetail(page, id) {
  const response = await apiRequest(page, { path: `/competitions/${id}`, expectedStatus: 200 })
  return response.body?.data ?? response.body
}

function competitionConfig(detail) {
  return {
    name: detail.name,
    category: detail.category,
    category_id: detail.category_id,
    type: detail.type,
    format: detail.format,
    points_per_set: detail.points_per_set,
    qualified_per_group: detail.qualified_per_group,
    group_stage_best_of: detail.group_stage_best_of,
    knockout_stage_best_of: detail.knockout_stage_best_of,
    semifinal_best_of: detail.semifinal_best_of,
    final_best_of: detail.final_best_of,
    third_place_mode: detail.third_place_mode,
  }
}

async function integritySnapshot(page, tournamentName, competitionName, competitionId) {
  const isolation = await readCompetitionIsolationState(tournamentName, competitionName)
  const detail = await competitionDetail(page, competitionId)

  return {
    sporting: sportingState(isolation),
    structure: await structureSnapshot(tournamentName, competitionName),
    standings: isolation.standings,
    config: competitionConfig(detail),
    tournament: {
      status: isolation.tournament.status,
      closed_at: isolation.tournament.closed_at,
    },
  }
}

async function openCompetitionConfig(page) {
  const toggle = page.getByRole('button', { name: /Reglas y configuración/ })

  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click()
  }
}

async function openEditTournament(page, currentName) {
  await page.getByRole('button', { name: 'Editar torneo' }).click()
  const dialog = page.getByRole('dialog', { name: `Editar ${currentName}` })
  await expect(dialog).toBeVisible()
  return dialog
}

async function saveTournamentEdit(dialog) {
  await dialog.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(dialog).toBeHidden()
}

async function openEditCompetition(page) {
  await page.getByRole('button', { name: 'Editar competencia' }).click()
  const dialog = page.getByRole('dialog', { name: 'Editar competencia' })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('#competition-name')).toBeVisible()
  return dialog
}

async function saveCompetitionEdit(dialog) {
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click()
  await expect(dialog).toBeHidden()
}

async function expectNoGroupOrigin(scope) {
  await expect(scope).not.toContainText(GROUP_ORIGIN)
  await expect(scope).not.toContainText('Grupo A')
  await expect(scope).not.toContainText('Grupo B')
}

async function expectNoGroupStage(page) {
  await expect(page.getByRole('button', { name: /Fase de grupos/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Generar grupos' })).toHaveCount(0)
  await expect(page.getByText('Fase de grupos')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Ver partidos' })).toHaveCount(0)
}

async function expectNoPersistedGroups(tournamentName, competitionName, bracketGamesCount) {
  await expectCompetitionStructure(tournamentName, competitionName, {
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
}

async function playThirdPlace(page, match) {
  const block = thirdPlaceBlock(page)
  await expect(block).toContainText(match.winner)
  await expect(block).toContainText(match.loser)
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
}

function bracketGames(state) {
  return state.games.filter((game) => game.stage === 'bracket')
}

async function rejectCompetitionUpdate(page, competitionId, data) {
  return apiRequest(page, {
    method: 'PUT',
    path: `/competitions/${competitionId}`,
    data,
    expectedStatus: 422,
  })
}

test('C4: edición de torneos y competencias según el estado deportivo', async ({ page, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const { phase, finish } = createPhaseTimer('C4')
  const date = executionDate()
  let tournamentName = TOURNAMENT_CREATED
  let competitionName = COMPETITION_CREATED
  let tournamentId = null
  let competitionId = null
  let plan = null
  let beforeClose = null
  let closedAt = null

  await phase('sesión', async () => {
    const profile = await loginAsRole(page, 'organizer')
    expect(profile?.capabilities?.table_allocation_enabled).toBe(false)
    await page.getByRole('navigation').getByRole('link', { name: 'Torneos', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()
  })

  await phase('torneo', async () => {
    await createTournament(page, { name: TOURNAMENT_CREATED, location: LOCATION_CREATED, date })

    const row = tournamentRow(page, TOURNAMENT_CREATED)
    await expect(row).toContainText('Borrador')
    await expect(row).toContainText(date)
    await expect(row).toContainText(LOCATION_CREATED)

    const catalog = await listTournaments()
    expect(catalog.database).toBe('tdm_e2e')
    expect(catalog.names).toContain(TOURNAMENT_CREATED)
    expect(catalog.names).toContain('Torneo Demo TDM')

    const created = await tournamentByName(page, TOURNAMENT_CREATED)
    tournamentId = created.id
    expect(created.status).toBe('draft')
    expect(created.location).toBe(LOCATION_CREATED)

    await openTournamentByName(page, TOURNAMENT_CREATED)
  })

  await phase('edición del torneo', async () => {
    const dialog = await openEditTournament(page, TOURNAMENT_CREATED)
    await expect(dialog.locator('#tournament-name')).toHaveValue(TOURNAMENT_CREATED)
    await expect(dialog.locator('#tournament-location')).toHaveValue(LOCATION_CREATED)
    await expect(dialog.locator('#tournament-start-date')).toBeEnabled()
    await expect(dialog.locator('#tournament-end-date')).toBeEnabled()
    await captureStartDate(page, '01-antes-de-la-actividad')
    await dialog.locator('#tournament-name').fill(TOURNAMENT_EDITED)
    await dialog.locator('#tournament-location').fill(LOCATION_EDITED)
    await saveTournamentEdit(dialog)
    await expect(page.getByText('Torneo actualizado correctamente.')).toBeVisible()

    tournamentName = TOURNAMENT_EDITED
    await expect(page.getByRole('heading', { name: tournamentName, exact: true })).toBeVisible()

    const persisted = await tournamentSnapshot(page, tournamentId)
    expect(persisted.name).toBe(TOURNAMENT_EDITED)
    expect(persisted.location).toBe(LOCATION_EDITED)
    expect(persisted.status).toBe('draft')
    expect(persisted.start_date).toBe(date)

    const resolved = await tournamentByName(page, tournamentName)
    expect(resolved.id).toBe(tournamentId)
    expect(resolved.name).toBe(TOURNAMENT_EDITED)
    expect(resolved.location).toBe(LOCATION_EDITED)

    await page.getByRole('link', { name: 'Volver a torneos' }).click()
    await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()
    const editedRow = tournamentRow(page, tournamentName)
    await expect(editedRow).toContainText(LOCATION_EDITED)
    await expect(tournamentRow(page, TOURNAMENT_CREATED)).toHaveCount(0)
    await openTournamentByName(page, tournamentName)
  })

  await phase('competencia', async () => {
    const dialog = await openCreateCompetitionDialog(page)
    await fillCompetitionBasics(dialog, { name: COMPETITION_CREATED, category: 'Libre', type: 'singles' })
    await dialog.locator('#competition-format').selectOption('knockout_direct')
    await fillCompetitionRules(dialog, {
      format: 'knockout_direct',
      pointsPerSet: '21',
      thirdPlace: 'none',
      bestOf: { knockoutStage: '5', semifinal: '5', final: '5' },
    })
    await saveCompetition(dialog)

    const row = competitionRow(page, COMPETITION_CREATED)
    await expect(row).toContainText('Eliminación directa')
    await expect(row).toContainText('Esperando inscriptos')

    const created = await competitionByName(page, tournamentId, COMPETITION_CREATED)
    competitionId = created.id
    expect(created.points_per_set).toBe(21)
    expect(created.knockout_stage_best_of).toBe(5)
    expect(created.third_place_mode).toBe('none')
  })

  await phase('edición previa a la actividad', async () => {
    await competitionRow(page, COMPETITION_CREATED).getByRole('button', { name: 'Editar competencia' }).click()
    const dialog = page.getByRole('dialog', { name: 'Editar competencia' })
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('#competition-name')).toBeEnabled()
    await expect(dialog.locator('#competition-category')).toBeEnabled()
    await expect(dialog.locator('#competition-type')).toBeEnabled()
    await expect(dialog.locator('#competition-format')).toBeEnabled()
    await expect(dialog.locator('#competition-points-per-set')).toBeEnabled()
    await expect(dialog.locator('#competition-final-best-of')).toBeEnabled()
    await captureReview(page, '01-categoria-editable')

    await dialog.locator('#competition-name').fill(COMPETITION_EDITED)
    await dialog.locator('#competition-category').selectOption({ label: 'Primera' })
    await fillCompetitionRules(dialog, {
      format: 'knockout_direct',
      pointsPerSet: '11',
      thirdPlace: 'playoff',
      bestOf: { knockoutStage: '3', semifinal: '3', final: '3' },
    })
    await saveCompetitionEdit(dialog)
    await expect(page.getByText('Competencia actualizada correctamente.')).toBeVisible()

    competitionName = COMPETITION_EDITED
    const editedRow = competitionRow(page, competitionName)
    await expect(editedRow).toContainText('Eliminación directa')
    await expect(competitionRow(page, COMPETITION_CREATED)).toHaveCount(0)

    const persisted = await competitionDetail(page, competitionId)
    expect(persisted.name).toBe(COMPETITION_EDITED)
    expect(persisted.category_id).toBeTruthy()
    expect(persisted.category).toBe('primera')
    expect(persisted.type).toBe('singles')
    expect(persisted.format).toBe('knockout_direct')
    expect(persisted.points_per_set).toBe(11)
    expect(persisted.knockout_stage_best_of).toBe(3)
    expect(persisted.semifinal_best_of).toBe(3)
    expect(persisted.final_best_of).toBe(3)
    expect(persisted.third_place_mode).toBe('playoff')
    expect(persisted.is_structure_editable).toBe(true)

    const resolved = await competitionByName(page, tournamentId, competitionName)
    expect(resolved.id).toBe(competitionId)

    await openCompetitionByName(page, competitionName)
    await expect(page.getByRole('heading', { name: competitionName, exact: true })).toBeVisible()
    await expect(page.getByText(`${persisted.category} · Individual`)).toBeVisible()
    await openCompetitionConfig(page)
    await expect(summaryValue(page, 'Nombre')).toHaveText(COMPETITION_EDITED)
    await expect(summaryValue(page, 'Puntos por set')).toHaveText('11')
    await expect(summaryValue(page, 'Formato')).toHaveText('Eliminación directa')
    await expect(page.getByText('Eliminatorias: mejor de 3', { exact: true })).toBeVisible()
    await expect(page.getByText('Semifinal: mejor de 3', { exact: true })).toBeVisible()
    await expect(page.getByText('Final: mejor de 3', { exact: true })).toBeVisible()
    await expectNoGroupStage(page)
    await expectNoPersistedGroups(tournamentName, competitionName, 0)
  })

  await phase('inscripción', async () => {
    const dialog = await openSinglesRegistration(page, competitionName)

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

  await phase('check-in y llave', async () => {
    await backToCompetition(page, competitionName)
    await openSection(page, /Check-in/)
    await markAllPresent(page)
    await expect(page.getByText('Presente', { exact: true })).toHaveCount(4)
    await expect(page.getByText('Lista para generar llave', { exact: true })).toBeVisible()

    await openSection(page, /Llave eliminatoria/)
    await openBracketGeneration(page, competitionName)
    await generateBracket(page)
    await expect(summaryValue(page, 'Tamaño')).toHaveText('4')
    await expect(summaryValue(page, 'Pases directos')).toHaveText('0')
    await expect(page.getByRole('heading', { name: 'Semifinal', exact: true }).first()).toBeVisible()

    const pairs = await readSemifinalPairs(page)
    expect(pairs).toHaveLength(2)
    plan = planFromSemifinals(pairs)

    const afterBracket = await readCompetitionIsolationState(tournamentName, competitionName)
    expect(afterBracket.competition.points_per_set).toBe(11)
    expect(afterBracket.competition.semifinal_best_of).toBe(3)
    expect(afterBracket.competition.final_best_of).toBe(3)
    expect(afterBracket.competition.third_place_mode).toBe('playoff')

    const games = bracketGames(afterBracket)
    expect(games).toHaveLength(2)
    for (const game of games) {
      expect(game.round).toBe('Semifinal')
      expect(game.status).toBe('pending')
      expect(game.best_of).toBe(3)
      expect(game.sets_to_win).toBe(2)
      expect(game.sets).toEqual([])
    }

    const detail = await competitionDetail(page, competitionId)
    expect(detail.is_structure_editable).toBe(true)
    await expectNoPersistedGroups(tournamentName, competitionName, 2)
  })

  await phase('primer resultado', async () => {
    await playBracketMatch(page, plan.semifinals[0])

    const afterFirst = await readCompetitionIsolationState(tournamentName, competitionName)
    const finished = bracketGames(afterFirst).filter((game) => game.status === 'finished')
    expect(finished).toHaveLength(1)
    expect(finished[0].winner).toBe(plan.semifinals[0].winner)
    expect(finished[0].sets_count).toBe(2)
    expect(finished[0].best_of).toBe(3)
    expect(finished[0].sets_to_win).toBe(2)

    const detail = await competitionDetail(page, competitionId)
    expect(detail.is_structure_editable).toBe(false)
    expect(detail.structure_lock_reason).toBe(STRUCTURE_LOCK_MESSAGE)
    await expectNoPersistedGroups(tournamentName, competitionName, 2)
  })

  await phase('bloqueo deportivo', async () => {
    await backToCompetitionDetail(page, competitionName)
    await backToTournament(page, tournamentName)
    const dateDialog = await openEditTournament(page, tournamentName)
    await expect(dateDialog.getByText(START_DATE_ACTIVITY_MESSAGE)).toBeVisible()
    await expect(dateDialog.locator('#tournament-start-date')).toBeDisabled()
    await expect(dateDialog.locator('#tournament-name')).toBeEnabled()
    await expect(dateDialog.locator('#tournament-location')).toBeEnabled()
    await expect(dateDialog.locator('#tournament-end-date')).toBeEnabled()
    await captureStartDate(page, '02-con-actividad')
    await dateDialog.getByRole('button', { name: 'Cancelar' }).click()
    await expect(dateDialog).toBeHidden()
    await openCompetitionByName(page, competitionName)
    const dialog = await openEditCompetition(page)
    await expect(dialog.getByText(STRUCTURE_LOCK_MESSAGE)).toBeVisible()
    await expect(dialog.locator('#competition-name')).toBeEnabled()
    await expect(dialog.locator('#competition-category')).toBeDisabled()
    await expect(dialog.locator('#competition-type')).toBeDisabled()
    await expect(dialog.locator('#competition-format')).toBeDisabled()
    await expect(dialog.locator('#competition-points-per-set')).toBeDisabled()
    await expect(dialog.locator('#competition-knockout-stage-best-of')).toBeDisabled()
    await expect(dialog.locator('#competition-semifinal-best-of')).toBeDisabled()
    await expect(dialog.locator('#competition-final-best-of')).toBeDisabled()
    await expect(dialog.getByRole('radio', { name: /Partido por tercer puesto/ })).toBeDisabled()
    await expect(dialog.getByRole('radio', { name: /Sin tercer puesto/ })).toBeDisabled()
    await expect(dialog.getByRole('radio', { name: /Compartido/ })).toBeDisabled()
    await captureReview(page, '02-categoria-bloqueada')

    await dialog.locator('#competition-name').fill(COMPETITION_DESCRIPTIVE)
    await saveCompetitionEdit(dialog)

    competitionName = COMPETITION_DESCRIPTIVE
    await expect(page.getByRole('heading', { name: competitionName, exact: true })).toBeVisible()

    const persisted = await competitionDetail(page, competitionId)
    expect(persisted.name).toBe(COMPETITION_DESCRIPTIVE)
    expect(persisted.category).toBe('primera')
    expect(persisted.points_per_set).toBe(11)
    expect(persisted.format).toBe('knockout_direct')
    expect(persisted.final_best_of).toBe(3)
    expect(persisted.third_place_mode).toBe('playoff')
    expect(persisted.is_structure_editable).toBe(false)

    const resolved = await competitionByName(page, tournamentId, competitionName)
    expect(resolved.id).toBe(competitionId)
    await openCompetitionConfig(page)
    await expect(summaryValue(page, 'Nombre')).toHaveText(COMPETITION_DESCRIPTIVE)
  })

  await phase('rechazos deportivos', async () => {
    const current = await competitionDetail(page, competitionId)
    const categories = await apiRequest(page, { path: '/categories', expectedStatus: 200 })
    const otherCategory = collectionData(categories.body).find(
      (category) => Number(category.id) !== Number(current.category_id),
    )
    const attempts = [
      { category_id: otherCategory.id },
      { format: 'groups_knockout' },
      { points_per_set: 21 },
      { final_best_of: 5 },
      { third_place_mode: 'none' },
      { type: 'doubles' },
      { knockout_stage_best_of: 5 },
      { semifinal_best_of: 5 },
    ]

    for (const payload of attempts) {
      const before = await integritySnapshot(page, tournamentName, competitionName, competitionId)
      const rejected = await rejectCompetitionUpdate(page, competitionId, payload)
      const field = Object.keys(payload)[0]
      expect(rejected.body?.errors?.[field]?.[0]).toBe(STRUCTURE_LOCK_MESSAGE)
      const after = await integritySnapshot(page, tournamentName, competitionName, competitionId)
      assertUnchanged(before, after, `la competencia tras rechazar ${field}`)
    }
  })

  await phase('completar competencia', async () => {
    await openSection(page, /Llave eliminatoria/)
    await page.getByRole('link', { name: 'Ver llave', exact: true }).click()
    await expect(page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${competitionName}`) })).toBeVisible()

    await playBracketMatch(page, plan.semifinals[1])
    await expect(page.getByRole('button', { name: 'Generar siguiente ronda' })).toBeVisible()
    await generateNextRound(page)
    await expect(page.getByText('Partido por tercer puesto', { exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Final', exact: true }).first()).toBeVisible()

    const afterNextRound = await readCompetitionIsolationState(tournamentName, competitionName)
    const generated = bracketGames(afterNextRound)
    const finalGame = generated.find((game) => game.round === 'Final')
    const thirdGame = generated.find((game) => game.bracket_purpose === 'third_place')
    expect(finalGame.best_of).toBe(3)
    expect(finalGame.sets_to_win).toBe(2)
    expect(thirdGame.best_of).toBe(3)
    expect(thirdGame.sets_to_win).toBe(2)

    await playThirdPlace(page, plan.third)
    await playBracketMatch(page, plan.final)

    await expect(podiumCard(page, 'Campeón')).toContainText(plan.final.winner)
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.loser)
    await expect(podiumCard(page, '3.º puesto')).toContainText(plan.third.winner)
    await expect(podiumCard(page, '4.º puesto')).toContainText(plan.third.loser)
    await expectNoPersistedGroups(tournamentName, competitionName, 4)

    await backToCompetitionDetail(page, competitionName)
    await expect(page.getByText('Finalizada', { exact: true })).toBeVisible()
    beforeClose = await readFinalStandings(tournamentName, competitionName)
    expect(beforeClose.tournament_status).toBe('draft')
    expectClassification(beforeClose.standings, plan)

    const completed = await competitionDetail(page, competitionId)
    expect(completed.name).toBe(COMPETITION_DESCRIPTIVE)
    expect(completed.status_summary?.code).toBe('completed')
  })

  await phase('cierre', async () => {
    await backToTournament(page, tournamentName)
    const dialog = await openCloseTournamentDialog(page)
    await expect(dialog.getByText(`Campeón: ${plan.final.winner}`)).toBeVisible()
    await confirmCloseTournament(dialog)
    await expectTournamentClosed(page)

    const closed = await tournamentSnapshot(page, tournamentId)
    expect(closed.status).toBe('finished')
    expect(closed.closed_at).toBeTruthy()
    expect(closed.name).toBe(TOURNAMENT_EDITED)
    expect(closed.location).toBe(LOCATION_EDITED)
    closedAt = closed.closed_at

    const afterClose = await readFinalStandings(tournamentName, competitionName)
    expect(afterClose.tournament_status).toBe('finished')
    expect(afterClose.standings).toEqual(beforeClose.standings)
  })

  await phase('restricciones posteriores al cierre', async () => {
    const beforeReject = await integritySnapshot(page, tournamentName, competitionName, competitionId)
    const rejectedName = await rejectCompetitionUpdate(page, competitionId, {
      name: 'Singles C4 prohibida',
    })
    expect(rejectedName.body?.errors?.tournament?.[0]).toBe(TOURNAMENT_LOCK_MESSAGE)
    assertUnchanged(
      beforeReject,
      await integritySnapshot(page, tournamentName, competitionName, competitionId),
      'la competencia tras rechazar el nombre con el torneo cerrado',
    )

    const beforeSporting = await integritySnapshot(page, tournamentName, competitionName, competitionId)
    const rejectedSporting = await rejectCompetitionUpdate(page, competitionId, {
      points_per_set: 21,
    })
    expect(rejectedSporting.body?.errors).toBeTruthy()
    expect(Object.keys(rejectedSporting.body.errors).length).toBeGreaterThan(0)
    assertUnchanged(
      beforeSporting,
      await integritySnapshot(page, tournamentName, competitionName, competitionId),
      'la competencia tras rechazar la configuración con el torneo cerrado',
    )

    const beforeDescriptive = await tournamentSnapshot(page, tournamentId)
    const dialog = await openEditTournament(page, tournamentName)
    await expect(dialog.locator('#tournament-status')).toHaveCount(0)
    await expect(dialog.getByText(START_DATE_CLOSED_MESSAGE)).toBeVisible()
    await expect(dialog.locator('#tournament-start-date')).toBeDisabled()
    await expect(dialog.locator('#tournament-name')).toBeEnabled()
    await expect(dialog.locator('#tournament-location')).toBeEnabled()
    await expect(dialog.locator('#tournament-end-date')).toBeEnabled()
    await captureStartDate(page, '03-torneo-cerrado')
    await dialog.locator('#tournament-name').fill(TOURNAMENT_CLOSED)
    await dialog.locator('#tournament-location').fill(LOCATION_CLOSED)
    await dialog.locator('#tournament-end-date').fill(END_DATE_CLOSED)
    await saveTournamentEdit(dialog)
    await expect(page.getByText('Torneo actualizado correctamente.')).toBeVisible()

    tournamentName = TOURNAMENT_CLOSED
    await expect(page.getByRole('heading', { name: tournamentName, exact: true })).toBeVisible()
    await expect(page.getByText(LOCATION_CLOSED, { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Editar competencia' })).toHaveCount(0)
    await expect(competitionRow(page, competitionName).getByRole('button', { name: 'Editar competencia' })).toHaveCount(0)
    await expect(competitionRow(page, competitionName).getByRole('button', { name: 'Editar', exact: true })).toHaveCount(0)

    const persisted = await tournamentSnapshot(page, tournamentId)
    expect(persisted.name).toBe(TOURNAMENT_CLOSED)
    expect(persisted.location).toBe(LOCATION_CLOSED)
    expect(persisted.end_date).toBe(END_DATE_CLOSED)
    expect(persisted.status).toBe('finished')
    expect(persisted.closed_at).toBe(beforeDescriptive.closed_at)
    expect(persisted.closed_at).toBe(closedAt)

    const rejectedStartDate = await apiRequest(page, {
      method: 'PATCH',
      path: `/tournaments/${tournamentId}`,
      data: { start_date: '2026-01-01' },
      expectedStatus: 422,
    })
    expect(rejectedStartDate.body?.errors?.start_date?.[0]).toBe(START_DATE_CLOSED_MESSAGE)
    expect((await tournamentSnapshot(page, tournamentId)).start_date).toBe(date)

    const rejectedStatus = await apiRequest(page, {
      method: 'PATCH',
      path: `/tournaments/${tournamentId}`,
      data: { status: 'in_progress' },
      expectedStatus: 422,
    })
    expect(rejectedStatus.body?.errors?.status?.[0]).toBeTruthy()
    expect((await tournamentSnapshot(page, tournamentId)).status).toBe('finished')
    expect((await tournamentSnapshot(page, tournamentId)).closed_at).toBe(closedAt)

    const resolved = await tournamentByName(page, tournamentName)
    expect(resolved.id).toBe(tournamentId)

    const stillClosed = await integritySnapshot(page, tournamentName, competitionName, competitionId)
    expect(stillClosed.config.name).toBe(COMPETITION_DESCRIPTIVE)
    expect(stillClosed.standings).toEqual(beforeClose.standings)
    expect(stillClosed.tournament.status).toBe('finished')
  })

  await phase('estado definitivo', async () => {
    await page.reload()
    await expectTournamentClosed(page)
    await expect(page.getByRole('heading', { name: tournamentName, exact: true })).toBeVisible()

    const results = page.locator('article').filter({ hasText: competitionName })
    await expect(results).toContainText(`Campeón: ${plan.final.winner}`)
    await expect(results).toContainText(`Subcampeón: ${plan.final.loser}`)
    await expect(competitionRow(page, competitionName)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Nueva competencia' })).toHaveCount(0)

    await openCompetitionByName(page, competitionName)
    await expect(page.getByRole('heading', { name: competitionName, exact: true })).toBeVisible()
    await expect(page.getByText('Finalizada', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Editar competencia' })).toHaveCount(0)
    await openCompetitionConfig(page)
    await expect(summaryValue(page, 'Nombre')).toHaveText(COMPETITION_DESCRIPTIVE)
    await expect(summaryValue(page, 'Puntos por set')).toHaveText('11')

    await page.reload()
    await expect(page.getByRole('heading', { name: competitionName, exact: true })).toBeVisible()
    await expect(page.getByText('Finalizada', { exact: true })).toBeVisible()

    const afterReload = await readFinalStandings(tournamentName, competitionName)
    expect(afterReload.tournament_status).toBe('finished')
    expect(afterReload.standings).toEqual(beforeClose.standings)

    const isolation = await readCompetitionIsolationState(tournamentName, competitionName)
    expect(isolation.tournament.status).toBe('finished')
    expect(isolation.competition.name).toBe(COMPETITION_DESCRIPTIVE)
    expect(isolation.competition.points_per_set).toBe(11)
    expect(isolation.competition.final_best_of).toBe(3)
    expect(isolation.standings).toEqual(beforeClose.standings)
    expect(bracketGames(isolation)).toHaveLength(4)
    expect(bracketGames(isolation).every((game) => game.status === 'finished')).toBe(true)

    const persistedTournament = await tournamentSnapshot(page, tournamentId)
    expect(persistedTournament.name).toBe(TOURNAMENT_CLOSED)
    expect(persistedTournament.location).toBe(LOCATION_CLOSED)
    expect(persistedTournament.end_date).toBe(END_DATE_CLOSED)
    expect(persistedTournament.status).toBe('finished')
    expect(persistedTournament.closed_at).toBe(closedAt)

    await backToTournament(page, tournamentName)
    await page.getByRole('link', { name: 'Volver a torneos' }).click()
    await expect(tournamentRow(page, tournamentName)).toContainText(LOCATION_CLOSED)
    await expect(tournamentRow(page, tournamentName)).toContainText('Finalizado')

    const catalog = await listTournaments()
    expect(catalog.names).toContain(TOURNAMENT_CLOSED)
    expect(catalog.names).not.toContain(TOURNAMENT_CREATED)
    expect(catalog.names).not.toContain(TOURNAMENT_EDITED)
  })

  await finish()

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})
