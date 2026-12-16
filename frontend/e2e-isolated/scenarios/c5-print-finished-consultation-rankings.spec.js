import { readFile } from 'node:fs/promises'

import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { collectionData, apiRequest } from '../support/apiSession.js'
import { readCompetitionIsolationState } from '../support/competitionIsolationState.js'
import { DEMO_NAMES, resolveDemoCatalog, uniqueMatch } from '../support/demoCatalog.js'
import { readFinalStandings } from '../support/finalStandings.js'
import { expect, test } from '../support/fixture.js'
import { originLabel } from '../support/groupRanking.js'
import {
  backToCompetition,
  competitionRow,
  loginAsOrganizer,
  openCompetitionByName,
  openTournamentByName,
  tournamentRow,
} from '../support/navigation.js'
import {
  assertUnchanged,
  finalStandingsSnapshot,
  rankingsSnapshot,
  sportingSnapshot,
  teamSnapshot,
  tournamentSnapshot,
} from '../support/persistence.js'
import { readTeamCompetitionState } from '../support/teamCompetitionState.js'
import { createPhaseTimer } from '../support/timing.js'
import {
  confirmGenerateGroups,
  confirmSinglesRegistration,
  createTournament,
  fillCompetitionForm,
  findSinglesPlayerRow,
  markAllPresent,
  openCreateCompetitionDialog,
  openGenerateGroupsDialog,
  openSinglesRegistration,
  saveCompetition,
} from '../support/tournamentFlow.js'
import {
  DEFAULT_LOCATION,
  executionDate,
  expectStanding,
  openSection,
  podiumCard,
} from '../support/ui.js'

const FINISHED_SINGLES = 'Singles — Finalizada'
const FINISHED_DOUBLES = 'Dobles — Finalizada'
const BO5_TOURNAMENT = 'C5 Planillas'
const BO5_COMPETITION = 'C5 Planillas'
const BO5_PLAYERS = ['Carlos Perez', 'Juan Gomez', 'Pedro Ruiz', 'Marcos Diaz']

const GROUP_A_PLAYERS = ['Carlos Perez', 'Pedro Ruiz', 'Luis Lopez', 'Diego Silva']
const GROUP_B_PLAYERS = ['Juan Gomez', 'Marcos Diaz', 'Martin Castro', 'Nicolas Torres']
const GROUP_A_ONLY = ['Carlos Perez', 'Pedro Ruiz', 'Luis Lopez', 'Diego Silva']
const GROUP_B_ONLY = ['Juan Gomez', 'Marcos Diaz', 'Martin Castro', 'Nicolas Torres']

const GROUP_A_PAIRINGS = [
  ['Carlos Perez', 'Luis Lopez'],
  ['Pedro Ruiz', 'Diego Silva'],
  ['Carlos Perez', 'Pedro Ruiz'],
  ['Luis Lopez', 'Diego Silva'],
  ['Carlos Perez', 'Diego Silva'],
  ['Pedro Ruiz', 'Luis Lopez'],
]

const GROUP_B_PAIRINGS = [
  ['Juan Gomez', 'Martin Castro'],
  ['Marcos Diaz', 'Nicolas Torres'],
  ['Juan Gomez', 'Marcos Diaz'],
  ['Martin Castro', 'Nicolas Torres'],
  ['Juan Gomez', 'Nicolas Torres'],
  ['Marcos Diaz', 'Martin Castro'],
]

const BO5_PAIRINGS = [
  ['Carlos Perez', 'Pedro Ruiz'],
  ['Juan Gomez', 'Marcos Diaz'],
  ['Carlos Perez', 'Juan Gomez'],
  ['Pedro Ruiz', 'Marcos Diaz'],
  ['Carlos Perez', 'Marcos Diaz'],
  ['Juan Gomez', 'Pedro Ruiz'],
]

const SINGLES_ORIGINS = {
  'Carlos Perez': originLabel(1, 'Grupo A'),
  'Pedro Ruiz': originLabel(2, 'Grupo A'),
  'Juan Gomez': originLabel(1, 'Grupo B'),
  'Marcos Diaz': originLabel(2, 'Grupo B'),
}

const DOUBLES_ORIGINS = {
  'Carlos Perez / Juan Gomez': originLabel(1, 'Grupo A'),
  'Pedro Ruiz / Marcos Diaz': originLabel(2, 'Grupo A'),
  'Luis Lopez / Martin Castro': originLabel(1, 'Grupo B'),
  'Diego Silva / Nicolas Torres': originLabel(2, 'Grupo B'),
}

const TEAM_ORIGINS = {
  Andes: originLabel(1, 'Grupo A'),
  Patagonia: originLabel(2, 'Grupo A'),
}

const EXPECTED_SINGLES_STANDINGS = [
  { display_name: 'Carlos Perez', position: 1, position_range_end: 1, source: 'final' },
  { display_name: 'Juan Gomez', position: 2, position_range_end: 2, source: 'final' },
  { display_name: 'Pedro Ruiz', position: 3, position_range_end: 3, source: 'third_place_playoff' },
  { display_name: 'Marcos Diaz', position: 4, position_range_end: 4, source: 'third_place_playoff' },
  { display_name: 'Luis Lopez', position: 5, position_range_end: 6, source: 'group_stage' },
  { display_name: 'Martin Castro', position: 5, position_range_end: 6, source: 'group_stage' },
  { display_name: 'Diego Silva', position: 7, position_range_end: 8, source: 'group_stage' },
  { display_name: 'Nicolas Torres', position: 7, position_range_end: 8, source: 'group_stage' },
]

const EXPECTED_DOUBLES_STANDINGS = [
  { display_name: 'Carlos Perez / Juan Gomez', position: 1, position_range_end: 1, source: 'final' },
  { display_name: 'Pedro Ruiz / Marcos Diaz', position: 2, position_range_end: 2, source: 'final' },
  { display_name: 'Luis Lopez / Martin Castro', position: 3, position_range_end: 3, source: 'third_place_playoff' },
  { display_name: 'Diego Silva / Nicolas Torres', position: 4, position_range_end: 4, source: 'third_place_playoff' },
]

const EXPECTED_SINGLES_RANKING = [
  { display_name: 'Carlos Perez', position: 1, points: 100, events_count: 1 },
  { display_name: 'Juan Gomez', position: 2, points: 70, events_count: 1 },
  { display_name: 'Pedro Ruiz', position: 3, points: 50, events_count: 1 },
  { display_name: 'Marcos Diaz', position: 4, points: 40, events_count: 1 },
  { display_name: 'Diego Silva', position: 5, points: 2, events_count: 1 },
  { display_name: 'Luis Lopez', position: 5, points: 2, events_count: 1 },
  { display_name: 'Martin Castro', position: 5, points: 2, events_count: 1 },
  { display_name: 'Nicolas Torres', position: 5, points: 2, events_count: 1 },
]

const EXPECTED_DOUBLES_RANKING = [
  { display_name: 'Carlos Perez', position: 1, points: 100, events_count: 1 },
  { display_name: 'Juan Gomez', position: 1, points: 100, events_count: 1 },
  { display_name: 'Marcos Diaz', position: 3, points: 70, events_count: 1 },
  { display_name: 'Pedro Ruiz', position: 3, points: 70, events_count: 1 },
  { display_name: 'Luis Lopez', position: 5, points: 50, events_count: 1 },
  { display_name: 'Martin Castro', position: 5, points: 50, events_count: 1 },
  { display_name: 'Diego Silva', position: 7, points: 40, events_count: 1 },
  { display_name: 'Nicolas Torres', position: 7, points: 40, events_count: 1 },
]

const ANDES_VALLE_LINEUPS = [
  ['Carlos Perez', 'Marcos Diaz'],
  ['Martin Castro', 'Diego Silva'],
  ['Carlos Perez / Pablo Romero', 'Marcos Diaz / Tomas Herrera'],
  ['Felipe Rios', 'Hernan Molina'],
  ['Pablo Romero', 'Tomas Herrera'],
]

const FINAL_TIE_LINEUPS = [
  ['Carlos Perez', 'Juan Gomez'],
  ['Martin Castro', 'Luis Lopez'],
  ['Carlos Perez / Pablo Romero', 'Juan Gomez / Andres Vega'],
  ['Felipe Rios', 'Sergio Aguilar'],
  ['Pablo Romero', 'Andres Vega'],
]

const SLOT_LABELS = ['Individual 1', 'Individual 2', 'Dobles', 'Individual 3', 'Individual 4']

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

async function groupsOf(page, competitionId) {
  const response = await apiRequest(page, {
    path: `/competitions/${competitionId}/groups`,
    expectedStatus: 200,
  })

  return collectionData(response.body)
}

async function rankingStandings(page, rankingId) {
  const response = await apiRequest(page, {
    path: `/rankings/${rankingId}/standings`,
    expectedStatus: 200,
  })

  return collectionData(response.body).map((row) => ({
    position: row.position,
    display_name: row.display_name,
    points: row.points,
    events_count: row.events_count,
  }))
}

function groupByName(groups, name) {
  return uniqueMatch(groups, (item) => item.name === name, `el grupo ${name}`)
}

function namesOf(group) {
  return [...(group.entries ?? [])].map((entry) => entry.display_name).sort()
}

function pairKey(left, right) {
  return [left, right].sort().join(' | ')
}

function groupPairings(state, groupName) {
  return state.games
    .filter((game) => game.stage === 'group' && game.group_name === groupName)
    .map((game) => pairKey(game.entry1, game.entry2))
    .sort()
}

function expectedPairKeys(pairings) {
  return pairings.map(([left, right]) => pairKey(left, right)).sort()
}

async function openTournaments(page) {
  await page.goto('/tournaments')
  await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()
}

async function openRankings(page) {
  await page.goto('/rankings')
  await expect(page.getByRole('heading', { name: 'Rankings', exact: true })).toBeVisible()
}

async function waitCompetitionReady(page) {
  await expect(page.getByText('Cargando competencia...')).toHaveCount(0)
  const checkIn = page.getByRole('button', { name: /Check-in/ })
  await expect(checkIn).toBeVisible()
  await expect(checkIn.getByText('Cargando check-in...')).toHaveCount(0)
  await expect(checkIn).toContainText(/presente/)
}

async function openCompetitionReady(page, name) {
  await openCompetitionByName(page, name)
  await waitCompetitionReady(page)
}

async function openCompetitionDetail(page, competitionId, name) {
  await page.goto(`/competitions/${competitionId}`)
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  await waitCompetitionReady(page)
}

async function openGroupDetail(page, group, competitionId) {
  const bracketLoaded = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === `/api/v1/competitions/${competitionId}/bracket`,
  )
  await page.goto(
    `/groups/${group.id}?competitionId=${competitionId}&groupName=${encodeURIComponent(group.name)}`,
  )
  await expect(page.getByRole('heading', { name: new RegExp(group.name) })).toBeVisible()
  await bracketLoaded
  await expect(page.getByRole('link', { name: 'Ver posiciones' })).toBeVisible()
}

async function openGroupStandings(page, group, competitionId) {
  const bracketLoaded = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === `/api/v1/competitions/${competitionId}/bracket`,
  )
  await page.goto(
    `/groups/${group.id}/standings?competitionId=${competitionId}&groupName=${encodeURIComponent(group.name)}`,
  )
  await expect(page.getByRole('heading', { name: new RegExp(group.name) })).toBeVisible()
  await bracketLoaded
  await expect(page.getByText('Cargando posiciones...')).toHaveCount(0)
}

async function openBracket(page, competitionName) {
  await openSection(page, /Llave eliminatoria/)
  await page.getByRole('link', { name: /Ver llave|Llave eliminatoria/ }).first().click()
  await expect(
    page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${competitionName}`) }),
  ).toBeVisible()
}

function headerValue(sheet, label) {
  return sheet
    .locator('.header-table th')
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator('xpath=following-sibling::td[1]')
}

function metaValue(sheet, label) {
  return sheet
    .locator('.print-meta dt')
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator('xpath=following-sibling::dd[1]')
}

async function expectEmptyCells(locator) {
  const count = await locator.count()
  expect(count).toBeGreaterThan(0)

  for (let index = 0; index < count; index += 1) {
    await expect(locator.nth(index)).toHaveText('')
  }
}

async function expectOfficialSheet(sheet, options) {
  await expect(sheet).toBeVisible()
  await expect(sheet).toHaveClass(new RegExp(options.orientation === 'landscape' ? 'print--landscape' : 'print--portrait'))
  await expect(sheet).toHaveClass(/print-sheet--official/)
  await expect(sheet).toHaveClass(/print-sheet--g4/)
  await expect(headerValue(sheet, 'Torneo')).toHaveText(options.tournament)
  await expect(headerValue(sheet, 'Competencia')).toHaveText(options.competition)
  await expect(headerValue(sheet, 'Modalidad')).toHaveText(options.modality)
  await expect(headerValue(sheet, 'Grupo')).toHaveText(options.group)
  await expect(headerValue(sheet, 'Formato')).toHaveText(`Mejor de ${options.bestOf}`)
  await expect(headerValue(sheet, 'Clasifican')).toHaveText(String(options.qualified))

  const names = sheet.locator('.matrix-name')
  await expect(names).toHaveCount(options.participants.length)

  for (const name of options.participants) {
    await expect(names.filter({ hasText: name })).toHaveCount(1)
  }

  for (const name of options.foreign ?? []) {
    await expect(sheet.getByText(name, { exact: true })).toHaveCount(0)
  }

  await expect(sheet.locator('.match-block')).toHaveCount(options.pairings.length)

  for (const [left, right] of options.pairings) {
    await expect(
      sheet
        .locator('.match-block')
        .filter({ has: sheet.page().locator('.match-name', { hasText: left }) })
        .filter({ has: sheet.page().locator('.match-name', { hasText: right }) }),
    ).toHaveCount(1)
  }

  const firstMatch = sheet.locator('.match-block').first()

  for (let setNumber = 1; setNumber <= options.bestOf; setNumber += 1) {
    await expect(firstMatch.getByRole('columnheader', { name: `S${setNumber}`, exact: true })).toHaveCount(1)
  }

  await expect(
    firstMatch.getByRole('columnheader', { name: `S${options.bestOf + 1}`, exact: true }),
  ).toHaveCount(0)
  await expectEmptyCells(sheet.locator('.match-empty'))
  await expectEmptyCells(sheet.locator('.matrix-empty'))
  await expectEmptyCells(sheet.locator('.matrix-cell:not(.matrix-cell--self)'))
}

async function expectGenericDoublesSheet(sheet, { group, pairings }) {
  await expect(sheet).toBeVisible()
  await expect(sheet).toHaveClass(/print-sheet--generic/)
  await expect(sheet.getByRole('heading', { name: group, exact: true })).toBeVisible()
  await expect(metaValue(sheet, 'Torneo')).toHaveText(DEMO_NAMES.finishedTournament)
  await expect(metaValue(sheet, 'Competencia')).toHaveText(FINISHED_DOUBLES)
  await expect(metaValue(sheet, 'Modalidad')).toHaveText('Dobles')
  await expect(metaValue(sheet, 'Formato')).toHaveText('Mejor de 3')
  await expect(sheet.getByRole('columnheader', { name: 'Set 1' })).toBeVisible()
  await expect(sheet.getByRole('columnheader', { name: 'Set 2' })).toBeVisible()
  await expect(sheet.getByRole('columnheader', { name: 'Set 3' })).toBeVisible()
  await expect(sheet.getByRole('columnheader', { name: 'Set 4' })).toHaveCount(0)
  await expect(sheet.locator('tbody tr')).toHaveCount(pairings.length)

  for (const [left, right] of pairings) {
    const row = sheet.locator('tbody tr').filter({ hasText: left.split(' / ')[0] }).filter({ hasText: right.split(' / ')[0] })
    await expect(row).toHaveCount(1)
    await expect(row).toContainText(left.split(' / ')[1])
    await expect(row).toContainText(right.split(' / ')[1])
  }

  await expect(sheet.locator('.print-name').first()).toContainText('/')
  await expectEmptyCells(sheet.locator('.print-score-cell'))
  await expectEmptyCells(sheet.locator('.print-result-cell'))
}

async function expectPrintActions(page) {
  await expect(page.getByRole('button', { name: 'Imprimir', exact: true })).toBeEnabled()
}

async function expectBrowserPrint(page) {
  await page.evaluate(() => {
    window.__tdmPrintCalls = 0
    window.print = () => {
      window.__tdmPrintCalls += 1
    }
  })
  await page.getByRole('button', { name: 'Imprimir', exact: true }).click()
  expect(await page.evaluate(() => window.__tdmPrintCalls)).toBe(1)
}

async function expectPdfDownload(page, { pathSuffix, filename, preview }) {
  const requestPromise = page.waitForRequest((request) => {
    const url = new URL(request.url())

    return (
      request.method() === 'GET' &&
      url.pathname.endsWith(pathSuffix) &&
      url.searchParams.get('download') === '1'
    )
  })
  const downloadPromise = page.waitForEvent('download')

  await page.getByRole('button', { name: 'Descargar PDF' }).click()

  const request = await requestPromise
  expect(request.headers().authorization ?? '').toMatch(/^Bearer\s+\S+/)
  expect(request.url()).not.toMatch(/[?&](access_token|token)=/)

  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe(filename)

  const filePath = await download.path()
  expect(filePath).toBeTruthy()
  const bytes = await readFile(filePath)
  expect(bytes.subarray(0, 4).toString()).toBe('%PDF')

  await expect(page.getByRole('button', { name: 'Descargar PDF' })).toBeEnabled()
  await expect(preview).toBeVisible()
}

async function expectBracketOrigins(sheet, origins) {
  for (const [name, origin] of Object.entries(origins)) {
    const rows = sheet
      .locator('.side-row')
      .filter({ has: sheet.page().locator('.side-name', { hasText: name }) })
    const count = await rows.count()
    expect(count, `${name} aparece en la llave`).toBeGreaterThan(0)

    for (let index = 0; index < count; index += 1) {
      await expect(rows.nth(index).locator('.side-origin')).toHaveText(origin)
    }
  }
}

async function expectWinner(sheet, name) {
  const row = sheet
    .locator('.side-row--winner')
    .filter({ has: sheet.page().locator('.side-name', { hasText: name }) })
  await expect(row.first()).toBeVisible()
  await expect(row.first().locator('.winner-mark')).toHaveText('✓')
}

async function expectPodium(sheet, places) {
  await expect(sheet.locator('.podium-title')).toHaveText('Resultado final')
  await expect(sheet.locator('.podium-card--champion .podium-name')).toHaveText(places.champion)
  await expect(sheet.locator('.podium-top .podium-card').nth(1).locator('.podium-name')).toHaveText(places.runnerUp)
  await expect(sheet.locator('.podium-bottom .podium-card').nth(0).locator('.podium-name')).toHaveText(places.third)
  await expect(sheet.locator('.podium-card--fourth .podium-name')).toHaveText(places.fourth)

  if (places.origins) {
    await expect(sheet.locator('.podium-card--champion .podium-origin')).toHaveText(places.origins[places.champion])
    await expect(sheet.locator('.podium-top .podium-card').nth(1).locator('.podium-origin')).toHaveText(
      places.origins[places.runnerUp],
    )
    await expect(sheet.locator('.podium-bottom .podium-card').nth(0).locator('.podium-origin')).toHaveText(
      places.origins[places.third],
    )
    await expect(sheet.locator('.podium-card--fourth .podium-origin')).toHaveText(places.origins[places.fourth])
  }
}

async function expectRankingRow(page, expected) {
  const row = page.getByRole('row').filter({ has: page.getByText(expected.display_name, { exact: true }) })
  await expect(row).toHaveCount(1)
  const cells = row.getByRole('cell')
  await expect(cells.nth(0)).toHaveText(`${expected.position}°`)
  await expect(cells.nth(1)).toHaveText(expected.display_name)
  await expect(cells.nth(2)).toHaveText(String(expected.points))
  await expect(cells.nth(3)).toHaveText(String(expected.events_count))
}

async function openRanking(page, name) {
  await openRankings(page)
  const row = page.getByRole('row').filter({ has: page.getByText(name, { exact: true }) })
  await expect(row).toHaveCount(1)
  await row.getByRole('link', { name: 'Ver ranking' }).click()
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
}

async function openChampionHistory(page, competitionName) {
  const row = page.getByRole('row').filter({ has: page.getByText('Carlos Perez', { exact: true }) })
  await row.getByRole('link', { name: 'Ver historial' }).click()
  await expect(page.getByRole('heading', { name: 'Carlos Perez', exact: true })).toBeVisible()
  await expect(page.getByText('100 puntos · 1 competencia')).toBeVisible()
  const history = page.getByRole('row').filter({ hasText: competitionName })
  await expect(history).toHaveCount(1)
  await expect(history).toContainText(DEMO_NAMES.finishedTournament)
  await expect(history).toContainText(competitionName)
  await expect(history).toContainText('Campeón')
  await expect(history).toContainText('+100 pts')
}

async function revealRounds(page) {
  const summaries = page.locator('details summary').filter({ hasText: /^Ronda / })
  await expect(summaries.first()).toBeVisible()
  const count = await summaries.count()

  for (let index = 0; index < count; index += 1) {
    const details = summaries.nth(index).locator('xpath=ancestor::details[1]')

    if ((await details.getAttribute('open')) === null) {
      await summaries.nth(index).click()
      await expect(details).toHaveAttribute('open', '')
    }
  }
}

async function captureBaseline(page, demo, finishedSingles, finishedDoubles) {
  return {
    finishedTournament: await tournamentSnapshot(page, demo.finishedTournament.id),
    finishedSingles: await sportingSnapshot(DEMO_NAMES.finishedTournament, FINISHED_SINGLES),
    finishedDoubles: await sportingSnapshot(DEMO_NAMES.finishedTournament, FINISHED_DOUBLES),
    finishedSinglesStandings: await finalStandingsSnapshot(DEMO_NAMES.finishedTournament, FINISHED_SINGLES),
    finishedDoublesStandings: await finalStandingsSnapshot(DEMO_NAMES.finishedTournament, FINISHED_DOUBLES),
    groupsInProgress: await sportingSnapshot(
      DEMO_NAMES.activeTournament,
      DEMO_NAMES.groupsInProgressCompetition,
    ),
    singlesBracket: await sportingSnapshot(DEMO_NAMES.activeTournament, DEMO_NAMES.bracketCompetition),
    teams: await teamSnapshot(DEMO_NAMES.activeTournament, DEMO_NAMES.teamCompetition),
    rankings: await rankingsSnapshot(page),
    singlesRanking: await rankingStandings(page, demo.rankings.singles.id),
    doublesRanking: await rankingStandings(page, demo.rankings.doubles.id),
    finishedSinglesId: finishedSingles.id,
    finishedDoublesId: finishedDoubles.id,
  }
}

test('C5: impresión, consulta de torneos finalizados y rankings', async ({ page, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const { phase, finish } = createPhaseTimer('C5')
  let demo = null
  let finishedSingles = null
  let finishedDoubles = null
  let baseline = null
  let groupAInProgress = null
  let finishedSinglesGroupA = null
  let finishedDoublesGroupA = null

  await phase('precondiciones', async () => {
    const profile = await loginAsOrganizer(page)
    expect(profile?.capabilities?.table_allocation_enabled).toBe(false)

    demo = await resolveDemoCatalog(page)
    finishedSingles = await competitionByName(page, demo.finishedTournament.id, FINISHED_SINGLES)
    finishedDoubles = await competitionByName(page, demo.finishedTournament.id, FINISHED_DOUBLES)

    const groupsState = await readCompetitionIsolationState(
      DEMO_NAMES.activeTournament,
      DEMO_NAMES.groupsInProgressCompetition,
    )
    const finishedSinglesState = await readCompetitionIsolationState(
      DEMO_NAMES.finishedTournament,
      FINISHED_SINGLES,
    )
    const finishedDoublesState = await readCompetitionIsolationState(
      DEMO_NAMES.finishedTournament,
      FINISHED_DOUBLES,
    )
    const bracketState = await readCompetitionIsolationState(
      DEMO_NAMES.activeTournament,
      DEMO_NAMES.bracketCompetition,
    )
    const teamState = await readTeamCompetitionState(DEMO_NAMES.activeTournament, DEMO_NAMES.teamCompetition)

    expect(groupsState.tournament.status).toBe('in_progress')
    expect(namesOf(groupsState.groups.find((group) => group.name === 'Grupo A'))).toEqual([...GROUP_A_PLAYERS].sort())
    expect(namesOf(groupsState.groups.find((group) => group.name === 'Grupo B'))).toEqual([...GROUP_B_PLAYERS].sort())
    expect(groupPairings(groupsState, 'Grupo A')).toEqual(expectedPairKeys(GROUP_A_PAIRINGS))
    expect(groupPairings(groupsState, 'Grupo B')).toEqual(expectedPairKeys(GROUP_B_PAIRINGS))
    expect(groupsState.competition.group_stage_best_of).toBe(3)

    expect(finishedSinglesState.tournament.status).toBe('finished')
    expect(finishedSinglesState.standings).toEqual(EXPECTED_SINGLES_STANDINGS)
    expect(finishedSinglesState.origins).toEqual(
      Object.entries(SINGLES_ORIGINS)
        .map(([display_name, label]) => {
          const [position, group_name] = label.split(' · ')
          return { display_name, group_name, group_position: Number(position.replace('.º', '')) }
        })
        .sort((left, right) => left.display_name.localeCompare(right.display_name, 'es')),
    )
    expect((await readFinalStandings(DEMO_NAMES.finishedTournament, FINISHED_SINGLES)).standings).toEqual(
      EXPECTED_SINGLES_STANDINGS,
    )

    expect(finishedDoublesState.standings).toEqual(EXPECTED_DOUBLES_STANDINGS)
    expect(finishedDoublesState.origins).toEqual(
      Object.entries(DOUBLES_ORIGINS)
        .map(([display_name, label]) => {
          const [position, group_name] = label.split(' · ')
          return { display_name, group_name, group_position: Number(position.replace('.º', '')) }
        })
        .sort((left, right) => left.display_name.localeCompare(right.display_name, 'es')),
    )

    expect(bracketState.origins).toEqual(
      Object.entries(SINGLES_ORIGINS)
        .map(([display_name, label]) => {
          const [position, group_name] = label.split(' · ')
          return { display_name, group_name, group_position: Number(position.replace('.º', '')) }
        })
        .sort((left, right) => left.display_name.localeCompare(right.display_name, 'es')),
    )
    expect(bracketState.competition.status_code).toBe('knockout_in_progress')

    expect(teamState.origins).toEqual(
      Object.entries(TEAM_ORIGINS)
        .map(([display_name, label]) => {
          const [position, group_name] = label.split(' · ')
          return { display_name, group_name, group_position: Number(position.replace('.º', '')) }
        })
        .sort((left, right) => left.display_name.localeCompare(right.display_name, 'es')),
    )

    const finishedTie = uniqueMatch(
      teamState.team_ties,
      (tie) =>
        tie.stage === 'group' &&
        ((tie.entry1 === 'Andes' && tie.entry2 === 'Valle') || (tie.entry1 === 'Valle' && tie.entry2 === 'Andes')),
      'el enfrentamiento Andes vs Valle',
    )
    expect(finishedTie.status).toBe('finished')
    expect(finishedTie.winner).toBe('Andes')
    expect(finishedTie.format_name).toBe('Copa 5')
    expect(finishedTie.victories_required).toBe(3)
    expect(finishedTie.rubbers).toHaveLength(5)
    expect(finishedTie.rubbers.filter((rubber) => rubber.status === 'not_needed')).toHaveLength(2)

    const liveTie = uniqueMatch(
      teamState.team_ties,
      (tie) => tie.stage === 'bracket' && tie.round === 'Final',
      'la final de equipos',
    )
    expect(liveTie.status).toBe('in_progress')
    expect([liveTie.entry1, liveTie.entry2].sort()).toEqual(['Andes', 'Patagonia'])

    expect(await rankingStandings(page, demo.rankings.singles.id)).toEqual(EXPECTED_SINGLES_RANKING)
    expect(await rankingStandings(page, demo.rankings.doubles.id)).toEqual(EXPECTED_DOUBLES_RANKING)

    const inProgressGroups = await groupsOf(page, demo.groupsInProgressCompetition.id)
    groupAInProgress = groupByName(inProgressGroups, 'Grupo A')
    finishedSinglesGroupA = groupByName(await groupsOf(page, finishedSingles.id), 'Grupo A')
    finishedDoublesGroupA = groupByName(await groupsOf(page, finishedDoubles.id), 'Grupo A')

    baseline = await captureBaseline(page, demo, finishedSingles, finishedDoubles)
    expect(baseline.finishedTournament.status).toBe('finished')
  })

  await phase('planilla individual de grupo', async () => {
    await openTournamentByName(page, DEMO_NAMES.activeTournament)
    await openCompetitionReady(page, DEMO_NAMES.groupsInProgressCompetition)
    await openGroupDetail(page, groupAInProgress, demo.groupsInProgressCompetition.id)
    await page.getByRole('link', { name: 'Imprimir grupo' }).click()
    await expect(page.getByRole('heading', { name: 'Planilla del Grupo A', exact: true })).toBeVisible()
    await expectPrintActions(page)
    await expect(page.getByRole('button', { name: 'Descargar PDF' })).toBeEnabled()

    await expectOfficialSheet(page.locator('.group-print-sheet'), {
      tournament: DEMO_NAMES.activeTournament,
      competition: DEMO_NAMES.groupsInProgressCompetition,
      modality: 'Singles',
      group: 'Grupo A',
      bestOf: 3,
      qualified: 2,
      participants: GROUP_A_PLAYERS,
      foreign: GROUP_B_ONLY,
      pairings: GROUP_A_PAIRINGS,
      orientation: 'portrait',
    })

    await expectBrowserPrint(page)
    await expectPdfDownload(page, {
      pathSuffix: `/groups/${groupAInProgress.id}/print/pdf`,
      filename: 'grupo-a.pdf',
      preview: page.locator('.group-print-sheet'),
    })
  })

  await phase('todas las planillas de grupos', async () => {
    await openCompetitionDetail(
      page,
      demo.groupsInProgressCompetition.id,
      DEMO_NAMES.groupsInProgressCompetition,
    )
    await openSection(page, /Fase de grupos/)
    await page.getByRole('link', { name: 'Imprimir grupos' }).click()
    await expect(page.getByRole('heading', { name: 'Planillas de grupos', exact: true })).toBeVisible()
    await expect(page.getByText('2 grupos', { exact: true })).toBeVisible()
    await expectPrintActions(page)

    const sheets = page.locator('.group-print-sheet')
    await expect(sheets).toHaveCount(2)

    await expectOfficialSheet(sheets.filter({ has: page.locator('.header-table td', { hasText: /^Grupo A$/ }) }), {
      tournament: DEMO_NAMES.activeTournament,
      competition: DEMO_NAMES.groupsInProgressCompetition,
      modality: 'Singles',
      group: 'Grupo A',
      bestOf: 3,
      qualified: 2,
      participants: GROUP_A_PLAYERS,
      foreign: GROUP_B_ONLY,
      pairings: GROUP_A_PAIRINGS,
      orientation: 'portrait',
    })

    await expectOfficialSheet(sheets.filter({ has: page.locator('.header-table td', { hasText: /^Grupo B$/ }) }), {
      tournament: DEMO_NAMES.activeTournament,
      competition: DEMO_NAMES.groupsInProgressCompetition,
      modality: 'Singles',
      group: 'Grupo B',
      bestOf: 3,
      qualified: 2,
      participants: GROUP_B_PLAYERS,
      foreign: GROUP_A_ONLY,
      pairings: GROUP_B_PAIRINGS,
      orientation: 'portrait',
    })

    await expectPdfDownload(page, {
      pathSuffix: `/competitions/${demo.groupsInProgressCompetition.id}/groups/print/pdf`,
      filename: 'grupos-singles-grupos-en-progreso.pdf',
      preview: page.locator('.group-print-sheet').first(),
    })
    await expect(page.locator('.group-print-sheet')).toHaveCount(2)
  })

  await phase('planilla BO5 propia', async () => {
    await openTournaments(page)
    await createTournament(page, {
      name: BO5_TOURNAMENT,
      location: DEFAULT_LOCATION,
      date: executionDate(),
    })
    await openTournamentByName(page, BO5_TOURNAMENT)

    const dialog = await openCreateCompetitionDialog(page)
    await fillCompetitionForm(dialog, {
      name: BO5_COMPETITION,
      category: 'Libre',
      type: 'singles',
      format: 'groups_knockout',
      pointsPerSet: '11',
      qualifiedPerGroup: '2',
      thirdPlace: 'playoff',
      bestOf: { groupStage: '5', knockoutStage: '5', semifinal: '5', final: '5' },
    })
    await saveCompetition(dialog)
    await openCompetitionReady(page, BO5_COMPETITION)

    const registration = await openSinglesRegistration(page, BO5_COMPETITION)

    for (const player of BO5_PLAYERS) {
      const row = await findSinglesPlayerRow(registration, player)
      await row.getByRole('checkbox').check()
    }

    await expect(registration.getByText('4 seleccionados')).toBeVisible()
    await confirmSinglesRegistration(registration)
    await backToCompetition(page, BO5_COMPETITION)
    await waitCompetitionReady(page)
    await openSection(page, /Check-in/)
    await markAllPresent(page)
    await expect(page.getByText('Presente', { exact: true })).toHaveCount(4)

    const groupsDialog = await openGenerateGroupsDialog(page)
    await groupsDialog.getByRole('spinbutton', { name: 'Cantidad de grupos' }).fill('1')
    await expect(groupsDialog.getByText('4 jugadores · 1 grupo')).toBeVisible()
    await confirmGenerateGroups(groupsDialog)

    const groupRow = page.getByRole('row').filter({ hasText: 'Grupo A' })
    await expect(groupRow.getByRole('cell').nth(1)).toHaveText('4')
    await expect(groupRow.getByRole('cell').nth(2)).toHaveText('0/6')

    const created = await readCompetitionIsolationState(BO5_TOURNAMENT, BO5_COMPETITION)
    expect(created.competition.group_stage_best_of).toBe(5)
    expect(created.groups).toHaveLength(1)
    expect(namesOf(created.groups[0])).toEqual([...BO5_PLAYERS].sort())
    expect(groupPairings(created, created.groups[0].name)).toEqual(expectedPairKeys(BO5_PAIRINGS))
    expect(created.games.every((game) => game.status === 'pending' && game.winner === null)).toBe(true)

    await groupRow.getByRole('link', { name: 'Ver partidos' }).click()
    await expect(page.getByRole('heading', { name: /Grupo A/ })).toBeVisible()
    await page.getByRole('link', { name: 'Imprimir grupo' }).click()
    await expect(page.getByRole('heading', { name: 'Planilla del Grupo A', exact: true })).toBeVisible()

    await expectOfficialSheet(page.locator('.group-print-sheet'), {
      tournament: BO5_TOURNAMENT,
      competition: BO5_COMPETITION,
      modality: 'Singles',
      group: 'Grupo A',
      bestOf: 5,
      qualified: 2,
      participants: BO5_PLAYERS,
      pairings: BO5_PAIRINGS,
      orientation: 'landscape',
    })

    const afterPrint = await readCompetitionIsolationState(BO5_TOURNAMENT, BO5_COMPETITION)
    expect(afterPrint.games.every((game) => game.status === 'pending' && game.winner === null)).toBe(true)
    expect(afterPrint.competition.status_code).not.toBe('completed')
  })

  await phase('llave en curso con orígenes', async () => {
    await openTournaments(page)
    await openTournamentByName(page, DEMO_NAMES.activeTournament)
    await openCompetitionReady(page, DEMO_NAMES.bracketCompetition)
    await openBracket(page, DEMO_NAMES.bracketCompetition)
    await page.getByRole('link', { name: 'Imprimir llave' }).click()

    const sheet = page.locator('.bracket-print-sheet')
    await expect(sheet).toBeVisible()
    await expect(sheet.getByRole('heading', { name: 'Llave eliminatoria', exact: true })).toBeVisible()
    await expect(metaValue(sheet, 'Torneo')).toHaveText(DEMO_NAMES.activeTournament)
    await expect(metaValue(sheet, 'Competencia')).toHaveText(DEMO_NAMES.bracketCompetition)
    await expect(metaValue(sheet, 'Modalidad')).toHaveText('Singles')
    await expect(metaValue(sheet, 'Llave')).toHaveText('de 4')
    await expect(sheet.getByRole('heading', { name: 'Semifinal', exact: true })).toBeVisible()
    await expect(sheet.getByRole('heading', { name: 'Final', exact: true })).toBeVisible()
    await expectBracketOrigins(sheet, SINGLES_ORIGINS)
    await expect(sheet.locator('.podium')).toHaveCount(0)
    await expect(sheet.locator('.champion-badge')).toHaveCount(0)
    await expect(sheet.locator('th', { hasText: /^S[1-5]$/ })).toHaveCount(0)
    await expectPrintActions(page)
    await expectBrowserPrint(page)
    await expect(sheet).toBeVisible()
  })

  await phase('enfrentamientos por equipos', async () => {
    await openTournaments(page)
    await openTournamentByName(page, DEMO_NAMES.activeTournament)
    await openCompetitionReady(page, DEMO_NAMES.teamCompetition)
    await openSection(page, /Fase de grupos/)
    await expect(page.getByRole('link', { name: 'Imprimir grupos' })).toHaveCount(0)

    const teamGroups = await groupsOf(page, demo.teamCompetition.id)
    const teamGroupA = groupByName(teamGroups, 'Grupo A')
    await openGroupDetail(page, teamGroupA, demo.teamCompetition.id)
    await expect(page.getByRole('link', { name: 'Imprimir grupo' })).toHaveCount(0)

    const teamState = await readCompetitionIsolationState(DEMO_NAMES.activeTournament, DEMO_NAMES.teamCompetition)
    const finishedTie = uniqueMatch(
      teamState.team_ties,
      (tie) =>
        tie.stage === 'group' &&
        ((tie.entry1 === 'Andes' && tie.entry2 === 'Valle') || (tie.entry1 === 'Valle' && tie.entry2 === 'Andes')),
      'el enfrentamiento Andes vs Valle',
    )
    await page.goto(`/team-ties/${finishedTie.id}`)
    await expect(page.getByRole('heading', { name: /Andes|Valle/ })).toBeVisible()
    await page.getByRole('link', { name: 'Imprimir encuentro' }).click()

    const finishedSheet = page.locator('.team-tie-print-sheet')
    await expect(finishedSheet).toBeVisible()
    await expect(finishedSheet.locator('.print-title')).toContainText('Andes')
    await expect(finishedSheet.locator('.print-title')).toContainText('Valle')
    await expect(metaValue(finishedSheet, 'Torneo')).toHaveText(DEMO_NAMES.activeTournament)
    await expect(metaValue(finishedSheet, 'Competencia')).toHaveText(DEMO_NAMES.teamCompetition)
    await expect(metaValue(finishedSheet, 'Modalidad')).toHaveText('Equipos')
    await expect(metaValue(finishedSheet, 'Contexto')).toContainText('Grupo A')
    await expect(finishedSheet.locator('.print-format')).toHaveText('Formato: Copa 5')
    await expect(finishedSheet.locator('.print-format-rule')).toHaveText(
      'Gana el primero en llegar a 3 victorias',
    )
    await expect(finishedSheet.locator('.print-score')).toContainText('Andes')
    await expect(finishedSheet.locator('.print-score')).toContainText('Valle')
    await expect(finishedSheet.locator('.print-score')).toContainText('3')
    await expect(finishedSheet.locator('.print-score')).toContainText('0')
    await expect(finishedSheet.locator('.print-winner')).toHaveText('Ganador: Andes')
    await expect(finishedSheet.locator('tbody tr')).toHaveCount(5)

    for (const [index, label] of SLOT_LABELS.entries()) {
      const row = finishedSheet.locator('tbody tr').nth(index)
      await expect(row.locator('td').nth(1)).toHaveText(label)
      await expect(row.locator('td').nth(2)).toContainText(ANDES_VALLE_LINEUPS[index][0])
      await expect(row.locator('td').nth(3)).toContainText(ANDES_VALLE_LINEUPS[index][1])
    }

    await expect(finishedSheet.locator('tbody tr').nth(3).locator('.print-status')).toHaveText('No necesario')
    await expect(finishedSheet.locator('tbody tr').nth(4).locator('.print-status')).toHaveText('No necesario')
    await expect(page.getByRole('button', { name: 'Descargar PDF' })).toBeEnabled()
    await expectPdfDownload(page, {
      pathSuffix: `/team-ties/${finishedTie.id}/print/pdf`,
      filename: 'enfrentamiento-andes-vs-valle.pdf',
      preview: finishedSheet,
    })

    await page.goto(`/team-ties/${demo.teamTie.id}`)
    await expect(page.getByRole('link', { name: 'Imprimir encuentro' })).toBeVisible()
    await page.getByRole('link', { name: 'Imprimir encuentro' }).click()

    const liveSheet = page.locator('.team-tie-print-sheet')
    await expect(liveSheet).toBeVisible()
    await expect(liveSheet.locator('.print-title')).toContainText('Andes')
    await expect(liveSheet.locator('.print-title')).toContainText('Patagonia')
    await expect(metaValue(liveSheet, 'Torneo')).toHaveText(DEMO_NAMES.activeTournament)
    await expect(metaValue(liveSheet, 'Competencia')).toHaveText(DEMO_NAMES.teamCompetition)
    await expect(metaValue(liveSheet, 'Modalidad')).toHaveText('Equipos')
    await expect(metaValue(liveSheet, 'Contexto')).toHaveText('Final')
    await expect(liveSheet.locator('.print-format')).toHaveText('Formato: Copa 5')
    await expect(liveSheet.locator('.print-format-rule')).toHaveText('Gana el primero en llegar a 3 victorias')
    await expect(liveSheet.locator('.print-score')).toBeVisible()
    await expect(liveSheet.locator('.print-score')).toContainText('Andes')
    await expect(liveSheet.locator('.print-score')).toContainText('Patagonia')
    await expect(liveSheet.locator('.print-winner')).toHaveCount(0)
    await expect(liveSheet.locator('tbody tr')).toHaveCount(5)

    for (const [index, label] of SLOT_LABELS.entries()) {
      const row = liveSheet.locator('tbody tr').nth(index)
      await expect(row.locator('td').nth(1)).toHaveText(label)
      await expect(row.locator('td').nth(2)).toContainText(FINAL_TIE_LINEUPS[index][0])
      await expect(row.locator('td').nth(3)).toContainText(FINAL_TIE_LINEUPS[index][1])
    }

    await expect(liveSheet.locator('tbody tr').nth(1).locator('.print-status')).toHaveText('Pendiente')

    await openCompetitionDetail(page, demo.teamCompetition.id, DEMO_NAMES.teamCompetition)
    await openBracket(page, DEMO_NAMES.teamCompetition)
    await page.getByRole('link', { name: 'Imprimir llave' }).click()

    const teamBracket = page.locator('.bracket-print-sheet')
    await expect(teamBracket).toBeVisible()
    await expect(metaValue(teamBracket, 'Torneo')).toHaveText(DEMO_NAMES.activeTournament)
    await expect(metaValue(teamBracket, 'Competencia')).toHaveText(DEMO_NAMES.teamCompetition)
    await expect(metaValue(teamBracket, 'Modalidad')).toHaveText('Equipos')
    await expect(metaValue(teamBracket, 'Llave')).toHaveText('de 2')
    await expect(teamBracket.getByRole('heading', { name: 'Final', exact: true })).toBeVisible()
    await expect(teamBracket.getByText('Andes', { exact: true }).first()).toBeVisible()
    await expect(teamBracket.getByText('Patagonia', { exact: true }).first()).toBeVisible()
    await expectBracketOrigins(teamBracket, TEAM_ORIGINS)
    await expect(teamBracket.getByText('Individual 1')).toHaveCount(0)
    await expect(teamBracket.locator('.podium')).toHaveCount(0)
  })

  await phase('consulta del torneo finalizado', async () => {
    await openTournaments(page)
    const finishedRow = tournamentRow(page, DEMO_NAMES.finishedTournament)
    await expect(finishedRow).toContainText('Finalizado')
    await openTournamentByName(page, DEMO_NAMES.finishedTournament)
    await expect(page.getByText('Torneo finalizado')).toBeVisible()
    await expect(page.getByText('Finalizado', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('Resultados del torneo')).toBeVisible()

    const singlesResult = page
      .locator('article')
      .filter({ has: page.getByText(FINISHED_SINGLES, { exact: true }) })
      .filter({ hasText: 'Subcampeón:' })
    await expect(singlesResult).toContainText('Campeón: Carlos Perez')
    await expect(singlesResult).toContainText('Subcampeón: Juan Gomez')
    await expect(singlesResult).toContainText('3.º puesto: Pedro Ruiz')

    const doublesResult = page
      .locator('article')
      .filter({ has: page.getByText(FINISHED_DOUBLES, { exact: true }) })
      .filter({ hasText: 'Subcampeón:' })
    await expect(doublesResult).toContainText('Campeón: Carlos Perez / Juan Gomez')
    await expect(doublesResult).toContainText('Subcampeón: Pedro Ruiz / Marcos Diaz')
    await expect(doublesResult).toContainText('3.º puesto: Luis Lopez / Martin Castro')

    await expect(competitionRow(page, FINISHED_SINGLES)).toContainText('Finalizada')
    await expect(competitionRow(page, FINISHED_DOUBLES)).toContainText('Finalizada')

    await openCompetitionReady(page, FINISHED_SINGLES)
    await expect(page.getByText('Finalizada', { exact: true }).first()).toBeVisible()
    await openSection(page, /Llave eliminatoria/)
    await expect(podiumCard(page, '🏆 Campeón')).toContainText('Carlos Perez')
    await expect(podiumCard(page, 'Subcampeón')).toContainText('Juan Gomez')
    await expect(podiumCard(page, '🥉 3.º puesto')).toContainText('Pedro Ruiz')
    await expect(podiumCard(page, '4.º puesto')).toContainText('Marcos Diaz')

    await openGroupStandings(page, finishedSinglesGroupA, finishedSingles.id)
    await expectStanding(page, 'Carlos Perez', { position: 1, won: 3, lost: 0, status: 'Clasifica' })
    await expectStanding(page, 'Pedro Ruiz', { position: 2, won: 2, lost: 1, status: 'Clasifica' })
    await expectStanding(page, 'Luis Lopez', { position: 3, won: 1, lost: 2, status: 'Eliminado' })
    await expectStanding(page, 'Diego Silva', { position: 4, won: 0, lost: 3, status: 'Eliminado' })

    await openGroupDetail(page, finishedSinglesGroupA, finishedSingles.id)
    await revealRounds(page)
    await expect(page.getByText('Finalizado', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('Ganador: Carlos Perez').first()).toBeVisible()
    await expect(page.getByText(/Detalle:/).first()).toBeVisible()
    await page.getByRole('link', { name: 'Imprimir grupo' }).click()
    await expectOfficialSheet(page.locator('.group-print-sheet'), {
      tournament: DEMO_NAMES.finishedTournament,
      competition: FINISHED_SINGLES,
      modality: 'Singles',
      group: 'Grupo A',
      bestOf: 3,
      qualified: 2,
      participants: GROUP_A_PLAYERS,
      foreign: GROUP_B_ONLY,
      pairings: GROUP_A_PAIRINGS,
      orientation: 'portrait',
    })

    await openCompetitionDetail(page, finishedSingles.id, FINISHED_SINGLES)
    await openBracket(page, FINISHED_SINGLES)
    await expect(page.getByText('Carlos Perez').first()).toBeVisible()
    await page.getByRole('link', { name: 'Imprimir llave' }).click()

    const singlesBracket = page.locator('.bracket-print-sheet')
    await expect(metaValue(singlesBracket, 'Torneo')).toHaveText(DEMO_NAMES.finishedTournament)
    await expect(metaValue(singlesBracket, 'Competencia')).toHaveText(FINISHED_SINGLES)
    await expect(metaValue(singlesBracket, 'Modalidad')).toHaveText('Singles')
    await expect(singlesBracket.getByRole('heading', { name: 'Semifinal', exact: true })).toBeVisible()
    await expect(singlesBracket.getByRole('heading', { name: 'Final', exact: true })).toBeVisible()
    await expectBracketOrigins(singlesBracket, SINGLES_ORIGINS)
    await expectWinner(singlesBracket, 'Carlos Perez')
    await expectWinner(singlesBracket, 'Juan Gomez')
    await expectWinner(singlesBracket, 'Pedro Ruiz')
    await expectPodium(singlesBracket, {
      champion: 'Carlos Perez',
      runnerUp: 'Juan Gomez',
      third: 'Pedro Ruiz',
      fourth: 'Marcos Diaz',
      origins: SINGLES_ORIGINS,
    })
    await expect(singlesBracket.locator('.champion-name')).toHaveText('Carlos Perez')

    await page.goto(`/tournaments/${demo.finishedTournament.id}`)
    await expect(page.getByRole('heading', { name: DEMO_NAMES.finishedTournament, exact: true })).toBeVisible()
    await openCompetitionReady(page, FINISHED_DOUBLES)
    await expect(page.getByText('Finalizada', { exact: true }).first()).toBeVisible()
    await openSection(page, /Llave eliminatoria/)
    await expect(podiumCard(page, '🏆 Campeón')).toContainText('Carlos Perez / Juan Gomez')
    await expect(podiumCard(page, 'Subcampeón')).toContainText('Pedro Ruiz / Marcos Diaz')
    await expect(podiumCard(page, '🥉 3.º puesto')).toContainText('Luis Lopez / Martin Castro')
    await expect(podiumCard(page, '4.º puesto')).toContainText('Diego Silva / Nicolas Torres')

    await openGroupStandings(page, finishedDoublesGroupA, finishedDoubles.id)
    await expect(page.getByRole('row').filter({ hasText: 'Carlos Perez / Juan Gomez' })).toBeVisible()
    await expect(page.getByRole('row').filter({ hasText: 'Pedro Ruiz / Marcos Diaz' })).toBeVisible()

    await openGroupDetail(page, finishedDoublesGroupA, finishedDoubles.id)
    await revealRounds(page)
    await expect(page.getByText('Finalizado', { exact: true }).first()).toBeVisible()
    await page.getByRole('link', { name: 'Imprimir grupo' }).click()
    await expectGenericDoublesSheet(page.locator('.group-print-sheet'), {
      group: 'Grupo A',
      pairings: [['Carlos Perez / Juan Gomez', 'Pedro Ruiz / Marcos Diaz']],
    })

    await openCompetitionDetail(page, finishedDoubles.id, FINISHED_DOUBLES)
    await openBracket(page, FINISHED_DOUBLES)
    await page.getByRole('link', { name: 'Imprimir llave' }).click()

    const doublesBracket = page.locator('.bracket-print-sheet')
    await expect(metaValue(doublesBracket, 'Torneo')).toHaveText(DEMO_NAMES.finishedTournament)
    await expect(metaValue(doublesBracket, 'Competencia')).toHaveText(FINISHED_DOUBLES)
    await expect(metaValue(doublesBracket, 'Modalidad')).toHaveText('Dobles')
    await expectBracketOrigins(doublesBracket, DOUBLES_ORIGINS)
    await expectWinner(doublesBracket, 'Carlos Perez')
    await expectPodium(doublesBracket, {
      champion: 'Carlos Perez /\nJuan Gomez',
      runnerUp: 'Pedro Ruiz /\nMarcos Diaz',
      third: 'Luis Lopez /\nMartin Castro',
      fourth: 'Diego Silva /\nNicolas Torres',
      origins: {
        'Carlos Perez /\nJuan Gomez': DOUBLES_ORIGINS['Carlos Perez / Juan Gomez'],
        'Pedro Ruiz /\nMarcos Diaz': DOUBLES_ORIGINS['Pedro Ruiz / Marcos Diaz'],
        'Luis Lopez /\nMartin Castro': DOUBLES_ORIGINS['Luis Lopez / Martin Castro'],
        'Diego Silva /\nNicolas Torres': DOUBLES_ORIGINS['Diego Silva / Nicolas Torres'],
      },
    })
  })

  await phase('ranking e historial', async () => {
    await openRanking(page, DEMO_NAMES.singlesRanking)
    await expect(page.getByText('Individual · Temporada 2026')).toBeVisible()

    for (const row of EXPECTED_SINGLES_RANKING) {
      await expectRankingRow(page, row)
    }

    await openChampionHistory(page, FINISHED_SINGLES)

    await openRanking(page, DEMO_NAMES.doublesRanking)
    await expect(page.getByText('Dobles · Temporada 2026')).toBeVisible()

    for (const row of EXPECTED_DOUBLES_RANKING) {
      await expectRankingRow(page, row)
    }

    await openChampionHistory(page, FINISHED_DOUBLES)
  })

  await phase('persistencia y recarga', async () => {
    await page.goto(`/tournaments/${demo.finishedTournament.id}`)
    await expect(page.getByRole('heading', { name: DEMO_NAMES.finishedTournament, exact: true })).toBeVisible()
    await page.reload()
    await expect(page.getByText('Torneo finalizado')).toBeVisible()
    await expect(page.getByText('Resultados del torneo')).toBeVisible()
    await expect(
      page
        .locator('article')
        .filter({ has: page.getByText(FINISHED_SINGLES, { exact: true }) })
        .filter({ hasText: 'Subcampeón:' }),
    ).toContainText('Campeón: Carlos Perez')

    await page.goto(
      `/groups/${finishedSinglesGroupA.id}/print?competitionId=${finishedSingles.id}&groupName=${encodeURIComponent('Grupo A')}`,
    )
    await expect(page.getByRole('heading', { name: 'Planilla del Grupo A', exact: true })).toBeVisible()
    await expect(page.locator('.group-print-sheet')).toBeVisible()
    await page.reload()
    await expect(page.locator('.group-print-sheet')).toBeVisible()
    await expectOfficialSheet(page.locator('.group-print-sheet'), {
      tournament: DEMO_NAMES.finishedTournament,
      competition: FINISHED_SINGLES,
      modality: 'Singles',
      group: 'Grupo A',
      bestOf: 3,
      qualified: 2,
      participants: GROUP_A_PLAYERS,
      foreign: GROUP_B_ONLY,
      pairings: GROUP_A_PAIRINGS,
      orientation: 'portrait',
    })

    await openRanking(page, DEMO_NAMES.singlesRanking)
    await page.reload()
    await expect(page.getByRole('heading', { name: DEMO_NAMES.singlesRanking, exact: true })).toBeVisible()

    for (const row of EXPECTED_SINGLES_RANKING) {
      await expectRankingRow(page, row)
    }

    const after = await captureBaseline(page, demo, finishedSingles, finishedDoubles)
    assertUnchanged(baseline.finishedTournament, after.finishedTournament, 'el torneo finalizado')
    assertUnchanged(baseline.finishedSingles, after.finishedSingles, 'los resultados de singles finalizados')
    assertUnchanged(baseline.finishedDoubles, after.finishedDoubles, 'los resultados de dobles finalizados')
    assertUnchanged(
      baseline.finishedSinglesStandings,
      after.finishedSinglesStandings,
      'la clasificación final de singles',
    )
    assertUnchanged(
      baseline.finishedDoublesStandings,
      after.finishedDoublesStandings,
      'la clasificación final de dobles',
    )
    assertUnchanged(baseline.groupsInProgress, after.groupsInProgress, 'los grupos en progreso')
    assertUnchanged(baseline.singlesBracket, after.singlesBracket, 'la llave singles en curso')
    assertUnchanged(baseline.teams, after.teams, 'los enfrentamientos por equipos')
    assertUnchanged(baseline.rankings, after.rankings, 'el catálogo de rankings')
    assertUnchanged(baseline.singlesRanking, after.singlesRanking, 'el ranking singles')
    assertUnchanged(baseline.doublesRanking, after.doublesRanking, 'el ranking dobles')

    expect(allocation.hits).toEqual([])
    diagnostics.expectClean()
  })

  await finish()
})
