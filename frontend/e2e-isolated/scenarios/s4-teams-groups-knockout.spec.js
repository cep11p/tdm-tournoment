import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { expectCompetitionStructure } from '../support/competitionStructure.js'
import { readFinalStandings } from '../support/finalStandings.js'
import { expect, test } from '../support/fixture.js'
import {
  checkInCard,
  expectRegisteredPlayersBlocked,
  markTeamMembersPresent,
  closeRecordedTeamResult,
  defineRubberLineup,
  expectTeamResultContext,
  openGroupTie,
  openRubberResult,
  playRubber,
  registerTeam,
  rubberCard,
} from '../support/teamsUi.js'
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
import { apiRequest, bindApiSession, hasApiSession } from '../support/apiSession.js'
import { listTournaments } from '../support/reset.js'
import { readTeamCompetitionState, sportingState } from '../support/teamCompetitionState.js'
import {
  CHAMPION,
  expectedClassification,
  expectedOrigins,
  lineupFor,
  PLAYERS,
  planFromGroups,
  rankGroup,
  SLOT_MODALITIES,
  TEAM_NAMES,
  TEAMS,
  teamByName,
} from '../support/teamRoster.js'
import { createPhaseTimer } from '../support/timing.js'
import {
  confirmCloseTournament,
  confirmGenerateGroups,
  createTournament,
  expectTournamentClosed,
  fillCompetitionBasics,
  fillCompetitionRules,
  fillTeamSetup,
  generateBracket,
  openBracketGeneration,
  openCloseTournamentDialog,
  openCreateCompetitionDialog,
  openGenerateGroupsDialog,
  saveCompetition,
} from '../support/tournamentFlow.js'
import { saveSplitDecider, saveSplitOpening, saveStraightSets } from '../support/resultsUi.js'
import {
  bracketArticle,
  DEFAULT_LOCATION,
  executionDate,
  expectOrigins,
  expectStanding,
  openSection,
  podiumCard,
  resultDialog,
  summaryValue,
} from '../support/ui.js'

const TOURNAMENT = 'S4 Equipos'
const COMPETITION = 'Equipos S4'
const LOCATION = DEFAULT_LOCATION

async function ensureOrganizerApiSession(page) {
  if (hasApiSession(page)) {
    return
  }

  const pending = page.waitForRequest((request) => {
    try {
      return Boolean(request.headers().authorization) && new URL(request.url()).pathname.startsWith('/api/v1/')
    } catch {
      return false
    }
  })
  await page.reload()
  const request = await pending
  bindApiSession(page, request.headers().authorization, { role: 'organizer' })
  await expect(page.getByText('Copa 5 · primero en llegar a 3')).toBeVisible()
}

async function expectLineupRequiredBeforeRecording(page) {
  await ensureOrganizerApiSession(page)

  const card = rubberCard(page, 1)
  await expect(card.getByRole('button', { name: 'Cargar resultado' })).toHaveCount(0)

  const tieId = page.url().match(/team-ties\/(\d+)/)?.[1]
  expect(tieId).toBeTruthy()

  const tie = await apiRequest(page, {
    method: 'GET',
    path: `/team-ties/${tieId}`,
    expectedStatus: 200,
  })
  const rubber = (tie.body?.data?.team_tie_games ?? []).find((item) => item.slot_order === 1)
  const gameId = rubber?.game?.id
  expect(gameId).toBeTruthy()
  expect(rubber.lineup_complete).toBe(false)

  await page.goto(`/games/${gameId}`)
  await expect(page.getByText('Este partido todavía no tiene sus integrantes definidos.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Guardar set' })).toHaveCount(0)

  const rejected = await apiRequest(page, {
    method: 'POST',
    path: `/games/${gameId}/sets`,
    data: { set_number: 1, player1_score: 11, player2_score: 5 },
    expectedStatus: 422,
  })
  expect(rejected.body?.errors?.game?.[0]).toBe(
    'El partido debe tener sus integrantes definidos antes de registrar resultados.',
  )

  await page.goBack()
  await expect(page.getByText('Copa 5 · primero en llegar a 3')).toBeVisible()
}

function sortedNames(names) {
  return [...names].sort((left, right) => left.localeCompare(right, 'es', { sensitivity: 'base' }))
}

function teamCard(page, team) {
  return page.locator('article').filter({ hasText: team.name })
}

async function expectTeamMembers(page, team) {
  const card = teamCard(page, team)
  await expect(card).toContainText(team.name)
  await expect(card).toContainText('4 integrantes')

  for (const member of team.members) {
    await expect(card).toContainText(member)
  }
}

async function readGroupNames(page) {
  const cells = page.getByRole('cell').filter({ hasText: '4 integrantes' })
  await expect(cells).toHaveCount(2)
  const names = []

  for (let index = 0; index < 2; index += 1) {
    names.push((await cells.nth(index).innerText()).trim().split('\n')[0].trim())
  }

  return names
}

async function expectTeamStandings(page, ranked) {
  await expect(page.getByRole('columnheader', { name: 'Equipo' })).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: '4 integrantes' })).toHaveCount(2)
  await expectStanding(page, ranked.first, { position: 1, won: 1, lost: 0, status: 'Clasifica' })
  await expectStanding(page, ranked.second, { position: 2, won: 0, lost: 1, status: 'Eliminado' })
}

async function expectTieScore(page, winner, loser, winnerWins, loserWins) {
  const optionA = `${winner} ${winnerWins} - ${loserWins} ${loser}`
  const optionB = `${loser} ${loserWins} - ${winnerWins} ${winner}`
  const header = await page.locator('main header').innerText()
  expect(header.includes(optionA) || header.includes(optionB)).toBe(true)
}

async function playGroup(page, { mode }) {
  await expect(page.getByRole('columnheader', { name: 'Equipo' })).toBeVisible()
  await expect(page.getByText('Mesa del grupo')).toHaveCount(0)

  const names = await readGroupNames(page)
  expect(names).toHaveLength(2)
  const ranked = rankGroup(names)
  const winner = ranked.first
  const loser = ranked.second

  await openGroupTie(page)
  await expect(page.getByRole('heading', { name: new RegExp(`${winner}|${loser}`) })).toBeVisible()

  if (mode === 'sweep') {
    await expectLineupRequiredBeforeRecording(page)
  }

  let duplicateAllowed = null

  if (mode === 'sweep') {
    await defineRubberLineup(page, 1)
    duplicateAllowed = await defineRubberLineup(page, 3)
    let dialog = await openRubberResult(page, 1, winner)
    await expect(dialog.getByText(winner)).toBeVisible()
    await expect(dialog.getByText(loser)).toBeVisible()
    await saveStraightSets(dialog, winner)
    await expect(dialog).toBeVisible()
    await expectTeamResultContext(dialog, 3, winner)
    await expect(dialog.getByText(lineupFor(winner, 2)[0])).toHaveCount(0)
    await expect(page.locator('main header').getByText('En curso', { exact: true })).toBeVisible()
    await expect(page.getByText(`Ganador: ${winner}`)).toHaveCount(0)
    await expectTieScore(page, winner, loser, 1, 0)
    await saveStraightSets(dialog, winner)
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('Hay partidos pendientes con integrantes sin definir.')).toBeVisible()
    await expectTeamResultContext(dialog, 3, winner)
    await closeRecordedTeamResult(dialog)

    await defineRubberLineup(page, 2)
    dialog = await openRubberResult(page, 2, winner)
    await saveSplitOpening(dialog, winner)
    await expect(dialog).toBeVisible()
    await expectTeamResultContext(dialog, 2, winner)
    await expect(rubberCard(page, 2)).toContainText('En juego')
    await expect(dialog.locator('[data-score-input]').nth(0)).toBeDisabled()
    await expect(dialog.locator('[data-score-input]').nth(1)).toBeDisabled()
    await saveSplitDecider(dialog, winner)
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('El enfrentamiento ha finalizado.')).toBeVisible()
    await closeRecordedTeamResult(dialog)
  } else {
    for (const slot of [1, 2, 3, 4, 5]) {
      const observed = await defineRubberLineup(page, slot)

      if (observed !== null) {
        duplicateAllowed = observed
      }
    }

    let dialog = await openRubberResult(page, 1, winner)
    await dialog.getByRole('button', { name: 'Guardar resultado' }).click()
    await expect(dialog.getByText('Completá al menos un set para guardar el resultado.')).toBeVisible()
    await expect(dialog).toBeVisible()
    await saveStraightSets(dialog, winner)
    await expect(dialog).toBeVisible()
    await expectTeamResultContext(dialog, 2, loser)
    await expect(page.locator('main header').getByText('En curso', { exact: true })).toBeVisible()
    await expect(page.getByText(`Ganador: ${winner}`)).toHaveCount(0)
    await expectTieScore(page, winner, loser, 1, 0)
    await closeRecordedTeamResult(dialog)
    await expect(resultDialog(page)).toBeHidden()

    dialog = await openRubberResult(page, 2, loser)
    await saveStraightSets(dialog, loser)
    await expect(dialog).toBeVisible()
    await expectTeamResultContext(dialog, 3, winner)
    await saveStraightSets(dialog, winner)
    await expect(dialog).toBeVisible()
    await expectTeamResultContext(dialog, 4, loser)
    await saveSplitOpening(dialog, loser)
    await expect(dialog).toBeVisible()
    await expectTeamResultContext(dialog, 4, loser)
    await expect(rubberCard(page, 4)).toContainText('En juego')
    await saveSplitDecider(dialog, loser)
    await expect(dialog).toBeVisible()
    await expectTeamResultContext(dialog, 5, winner)
    await saveStraightSets(dialog, winner)
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('El enfrentamiento ha finalizado.')).toBeVisible()
    await closeRecordedTeamResult(dialog)
  }

  const expectedScore = mode === 'sweep' ? [3, 0] : [3, 2]
  await expect(page.locator('main header').getByText('Finalizado', { exact: true })).toBeVisible()
  await expect(page.getByText(`Ganador: ${winner}`)).toBeVisible()
  await expectTieScore(page, winner, loser, expectedScore[0], expectedScore[1])

  if (mode === 'sweep') {
    for (const slot of [4, 5]) {
      const card = rubberCard(page, slot)
      await expect(card).toContainText('No necesario')
      await expect(card).toContainText('El enfrentamiento ya estaba definido; este partido no fue necesario.')
      await expect(card.getByRole('button', { name: 'Cargar resultado' })).toHaveCount(0)
      await expect(card.getByRole('button', { name: /integrantes/ })).toHaveCount(0)
    }
  }

  await page.getByRole('button', { name: 'Volver al grupo' }).click()
  await expect(page.getByRole('heading', { name: /Grupo/ })).toBeVisible()
  await expect(page.getByText('Todos los enfrentamientos finalizados')).toBeVisible()
  await expect(page.getByText('Desempate')).toHaveCount(0)
  await expectTeamStandings(page, ranked)

  return { ...ranked, names, duplicateAllowed }
}

async function playFinal(page, match) {
  const article = bracketArticle(page, match.winner, match.loser)
  await expect(article).toHaveCount(1)
  await expectOrigins(article, match.origins)
  await article.locator('details summary').click()
  await article.getByRole('link', { name: 'Ver enfrentamiento' }).click()
  await expect(page.getByText('Copa 5 · primero en llegar a 3')).toBeVisible()

  await defineRubberLineup(page, 1)
  await defineRubberLineup(page, 2)
  let dialog = await openRubberResult(page, 1, match.winner)
  await saveStraightSets(dialog, match.winner)
  await expect(dialog).toBeVisible()
  await expectTeamResultContext(dialog, 2, match.winner)
  await expect(page.locator('main header').getByText('En curso', { exact: true })).toBeVisible()
  await expect(page.getByText(`Ganador: ${match.winner}`)).toHaveCount(0)
  await expectTieScore(page, match.winner, match.loser, 1, 0)
  await saveStraightSets(dialog, match.winner)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Hay partidos pendientes con integrantes sin definir.')).toBeVisible()
  await closeRecordedTeamResult(dialog)

  await playRubber(page, { slot: 3, winner: match.loser, split: false })
  await expect(page.locator('main header').getByText('En curso', { exact: true })).toBeVisible()
  await expect(page.getByText(`Ganador: ${match.winner}`)).toHaveCount(0)
  await expectTieScore(page, match.winner, match.loser, 2, 1)

  await playRubber(page, { slot: 4, winner: match.winner, split: false })

  await expect(page.locator('main header').getByText('Finalizado', { exact: true })).toBeVisible()
  await expect(page.getByText(`Ganador: ${match.winner}`)).toBeVisible()
  await expectTieScore(page, match.winner, match.loser, 3, 1)

  const leftover = rubberCard(page, 5)
  await expect(leftover).toContainText('No necesario')
  await expect(leftover).toContainText('El enfrentamiento ya estaba definido; este partido no fue necesario.')
  await expect(leftover.getByRole('button', { name: 'Cargar resultado' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Volver a la llave' }).click()
  await expect(page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${COMPETITION}`) })).toBeVisible()
  await expect(article).toContainText(`Ganador: ${match.winner}`)
  await expectOrigins(article, match.origins)
}

function expectClassification(rows, plan) {
  expect(rows).toHaveLength(4)
  expect(rows).toEqual(expectedClassification(plan))
  expect(rows.every((row) => TEAM_NAMES.includes(row.display_name))).toBe(true)
  expect(rows.some((row) => PLAYERS.includes(row.display_name))).toBe(false)
}

async function expectStructure(expected) {
  await expectCompetitionStructure(TOURNAMENT, COMPETITION, {
    format: 'groups_knockout',
    groups: expected.groups,
    entries: expected.entries,
    groupGames: 0,
    origins: expected.origins,
    bracketGames: 0,
  })
}

function findTie(state, left, right) {
  return state.team_ties.find(
    (tie) =>
      (tie.entry1 === left && tie.entry2 === right) || (tie.entry1 === right && tie.entry2 === left),
  )
}

function lineupOf(tie, teamName, slot) {
  const rubber = tie.rubbers.find((item) => item.slot_order === slot)
  return tie.entry1 === teamName ? rubber.lineup.entry1 : rubber.lineup.entry2
}

function expectPlayedLineup(tie, slot) {
  const rubber = tie.rubbers.find((item) => item.slot_order === slot)
  expect(rubber.modality).toBe(SLOT_MODALITIES[slot])
  expect(sortedNames(lineupOf(tie, tie.entry1, slot))).toEqual(sortedNames(lineupFor(tie.entry1, slot)))
  expect(sortedNames(lineupOf(tie, tie.entry2, slot))).toEqual(sortedNames(lineupFor(tie.entry2, slot)))
}

function expectRubberResult(tie, slot, winner, split) {
  const rubber = tie.rubbers.find((item) => item.slot_order === slot)
  expect(rubber.status).toBe('finished')
  expect(rubber.winner).toBe(winner)
  expect(rubber.sets_count).toBe(split ? 3 : 2)
  expectPlayedLineup(tie, slot)
}

function expectNotNeeded(tie, slot) {
  const rubber = tie.rubbers.find((item) => item.slot_order === slot)
  expect(rubber.status).toBe('not_needed')
  expect(rubber.sets_count).toBe(0)
  expect(rubber.sets).toEqual([])
  expect(rubber.modality).toBe(SLOT_MODALITIES[slot])
}

function expectMembers(state) {
  expect(state.entries).toHaveLength(4)
  expect(state.entries.map((entry) => entry.display_name).sort()).toEqual([...TEAM_NAMES].sort())

  const seen = []

  for (const entry of state.entries) {
    const team = teamByName(entry.display_name)
    expect(entry.members).toHaveLength(4)
    expect(entry.members.map((member) => member.display_name)).toEqual(team.members)
    seen.push(...entry.members.map((member) => member.display_name))
  }

  expect(seen).toHaveLength(16)
  expect(new Set(seen).size).toBe(16)
}

function expectCompletedTies(state, groups, plan) {
  const groupA = findTie(state, groups['Grupo A'].first, groups['Grupo A'].second)
  const groupB = findTie(state, groups['Grupo B'].first, groups['Grupo B'].second)
  const final = findTie(state, plan.final.winner, plan.final.loser)

  expect(groupA.status).toBe('finished')
  expect(groupA.winner).toBe(groups['Grupo A'].first)
  expect(groupA.score.entry1 + groupA.score.entry2).toBe(3)
  expectRubberResult(groupA, 1, groups['Grupo A'].first, false)
  expectRubberResult(groupA, 2, groups['Grupo A'].first, true)
  expectRubberResult(groupA, 3, groups['Grupo A'].first, false)
  expectNotNeeded(groupA, 4)
  expectNotNeeded(groupA, 5)

  expect(groupB.status).toBe('finished')
  expect(groupB.winner).toBe(groups['Grupo B'].first)
  expectRubberResult(groupB, 1, groups['Grupo B'].first, false)
  expectRubberResult(groupB, 2, groups['Grupo B'].second, false)
  expectRubberResult(groupB, 3, groups['Grupo B'].first, false)
  expectRubberResult(groupB, 4, groups['Grupo B'].second, true)
  expectRubberResult(groupB, 5, groups['Grupo B'].first, false)

  expect(final.status).toBe('finished')
  expect(final.winner).toBe(plan.final.winner)
  expect(final.stage).toBe('bracket')
  expectRubberResult(final, 1, plan.final.winner, false)
  expectRubberResult(final, 2, plan.final.winner, false)
  expectRubberResult(final, 3, plan.final.loser, false)
  expectRubberResult(final, 4, plan.final.winner, false)
  expectNotNeeded(final, 5)

  const rubbers = state.team_ties.flatMap((tie) => tie.rubbers)
  expect(rubbers.filter((rubber) => rubber.status === 'finished')).toHaveLength(12)
  expect(rubbers.filter((rubber) => rubber.status === 'not_needed')).toHaveLength(3)
  expect(rubbers.filter((rubber) => rubber.modality === 'doubles' && rubber.status === 'finished')).toHaveLength(3)
  expect(rubbers.some((rubber) => rubber.sets_count === 2 && rubber.status === 'finished')).toBe(true)
  expect(rubbers.some((rubber) => rubber.sets_count === 3 && rubber.status === 'finished')).toBe(true)
  expect(state.origins).toEqual(expectedOrigins(plan))
}

async function collectWriteActions(page, surface) {
  const names = [
    'Cargar resultado',
    'Definir integrantes',
    'Editar integrantes',
    'Guardar plantel',
    'Marcar todos presentes',
    'Limpiar check-in',
    'Registrar equipo',
    'Generar grupos',
    'Regenerar grupos y partidos',
    'Generar llave',
    'Generar llave eliminatoria',
    'Finalizar torneo',
    'Nueva competencia',
    'Agregar participante',
    'Editar competencia',
    'Generar enfrentamientos faltantes',
    'Generar todos contra todos',
  ]
  const visible = []

  for (const name of names) {
    const count = await page.getByRole('button', { name, exact: true }).count()
    const links = await page.getByRole('link', { name, exact: true }).count()

    if (count + links > 0) {
      visible.push(`${surface}: ${name} (${count + links})`)
    }
  }

  const memberButtons = page.getByRole('listitem').getByRole('button')
  const enabledMembers = []

  for (let index = 0; index < (await memberButtons.count()); index += 1) {
    const button = memberButtons.nth(index)

    if (await button.isEnabled()) {
      enabledMembers.push((await button.innerText()).trim())
    }
  }

  if (enabledMembers.length > 0) {
    visible.push(`${surface}: integrantes de check-in habilitados (${enabledMembers.join(', ')})`)
  }

  const ignored = new Set([
    'Cerrar sesión',
    'Claro',
    'Oscuro',
    'Todos',
    'Presentes',
    'Pendientes',
    'Volver',
    'Volver al grupo',
    'Volver a la llave',
    'Volver al torneo',
    'Check-in',
    'Participantes',
    'Fase de grupos',
    'Llave eliminatoria',
  ])
  const buttons = page.locator('main').getByRole('button')

  for (let index = 0; index < (await buttons.count()); index += 1) {
    const button = buttons.nth(index)

    if (!(await button.isVisible()) || !(await button.isEnabled())) {
      continue
    }

    const label = ((await button.innerText()) || (await button.getAttribute('aria-label')) || '').trim()

    if ((await button.getAttribute('aria-expanded')) !== null) {
      continue
    }

    if (
      !label ||
      ignored.has(label) ||
      label.startsWith('🌞') ||
      label.startsWith('🌙') ||
      label.startsWith('Check-in') ||
      label.startsWith('Participantes') ||
      label.startsWith('Fase de grupos') ||
      label.startsWith('Llave eliminatoria')
    ) {
      continue
    }

    visible.push(`${surface}: botón habilitado «${label}»`)
  }

  return visible
}

test('S4: equipos con grupos y eliminación directa posterior', async ({ page, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const { phase, finish } = createPhaseTimer('S4')
  const date = executionDate()
  let plan = null
  let beforeClose = null
  let beforeCloseState = null
  let duplicateDoublesAllowed = null
  const postCloseActions = []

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
    expect(catalog.names).not.toContain('S2 Singles')
    expect(catalog.names).not.toContain('S3 Dobles')

    await openTournamentByName(page, TOURNAMENT)
  })

  await phase('competencia', async () => {
    const dialog = await openCreateCompetitionDialog(page)
    await fillCompetitionBasics(dialog, { name: COMPETITION, category: 'Libre', type: 'team' })
    await expect(dialog.locator('#competition-team-size')).toHaveValue('4')
    await expect(dialog.locator('#competition-team-tie-format option', { hasText: 'Copa 5' })).toHaveCount(1)
    await fillTeamSetup(dialog, { teamSize: '4', teamTieFormatLabel: 'Copa 5' })
    await fillCompetitionRules(dialog, {
      format: 'groups_knockout',
      pointsPerSet: '11',
      qualifiedPerGroup: '1',
      thirdPlace: 'none',
      bestOf: { groupStage: '3', knockoutStage: '3', semifinal: '3', final: '3' },
    })
    await saveCompetition(dialog)

    const row = competitionRow(page, COMPETITION)
    await expect(row).toContainText('Sin grupos')
    await expect(row).toContainText('Equipos')
    await openCompetitionByName(page, COMPETITION)
    await expect(page.getByText('Libre · Equipos')).toBeVisible()
    await expect(page.getByText('Sin grupos', { exact: true })).toBeVisible()
  })

  await phase('inscripción', async () => {
    await page.getByRole('button', { name: /Participantes/ }).click()
    const listed = page.getByRole('dialog', { name: 'Equipos inscriptos' })
    await expect(listed.getByText('Todavía no hay equipos inscriptos.')).toBeVisible()
    await listed.getByRole('link', { name: 'Gestionar inscripciones' }).click()
    await expect(page.getByRole('heading', { name: `Equipos inscriptos - ${COMPETITION}` })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Inscripción', exact: true })).toHaveCount(0)
    await expect(page.getByText('Todavía no hay equipos registrados.')).toBeVisible()

    await registerTeam(page, TEAMS[0], { checkDuplicateSelection: true })
    await expectRegisteredPlayersBlocked(page)

    for (const team of TEAMS.slice(1)) {
      await registerTeam(page, team)
    }

    for (const team of TEAMS) {
      await expectTeamMembers(page, team)
    }

    await expect(page.locator('article').filter({ hasText: 'integrantes' })).toHaveCount(4)

    const registered = await readTeamCompetitionState(TOURNAMENT, COMPETITION)
    expectMembers(registered)
    expect(registered.entries.every((entry) => entry.checked_in_count === 0)).toBe(true)
    expect(registered.competition.type).toBe('team')
    expect(registered.competition.team_size).toBe(4)
    expect(registered.competition.format_name).toBe('Copa 5')
    expect(registered.competition.victories_required).toBe(3)
  })

  await phase('check-in', async () => {
    await backToCompetition(page, COMPETITION)
    await expect(page.getByText('4 inscriptos')).toBeVisible()
    await expect(page.getByText('4 equipos · 0 grupos')).toBeVisible()
    await openSection(page, /Check-in/)
    await expect(page.getByText('0 presentes · 16 pendientes')).toBeVisible()

    const andes = TEAMS[0]
    const andesCard = checkInCard(page, andes)
    await expect(andesCard).toContainText('0 de 4 presentes')

    for (const member of andes.members) {
      await expect(andesCard).toContainText(member)
    }

    await andesCard.getByRole('button', { name: andes.members[0] }).click()
    await expect(andesCard).toContainText('1 de 4 presentes')
    await expect(page.getByText('1 presente · 15 pendientes')).toBeVisible()

    const partial = await readTeamCompetitionState(TOURNAMENT, COMPETITION)
    const partialAndes = partial.entries.find((entry) => entry.display_name === 'Andes')
    expect(partialAndes.checked_in_count).toBe(1)
    expect(partialAndes.members[0].checked_in).toBe(true)
    expect(partialAndes.members.slice(1).every((member) => member.checked_in === false)).toBe(true)

    await markTeamMembersPresent(andesCard, andes.members.slice(1))

    await expect(andesCard).toContainText('4 de 4 presentes')

    for (const team of TEAMS.slice(1)) {
      const card = checkInCard(page, team)
      await expect(card).toContainText('0 de 4 presentes')

      await markTeamMembersPresent(card, team.members)

      await expect(card).toContainText('4 de 4 presentes')
    }

    await expect(page.getByText('4 de 4 presentes', { exact: true })).toHaveCount(4)
    await expect(page.getByText('16 presentes', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Presentes', exact: true }).click()
    await expect(page.getByText('4 de 4 presentes', { exact: true })).toHaveCount(4)
    await page.getByRole('button', { name: 'Pendientes', exact: true }).click()
    await expect(page.getByText('No hay resultados para ese filtro.')).toBeVisible()
    await page.getByRole('button', { name: 'Todos', exact: true }).click()

    const complete = await readTeamCompetitionState(TOURNAMENT, COMPETITION)
    expectMembers(complete)
    expect(complete.entries.every((entry) => entry.checked_in_count === 4)).toBe(true)
    expect(complete.entries.every((entry) => entry.members.every((member) => member.checked_in))).toBe(true)
  })

  await phase('grupos', async () => {
    const dialog = await openGenerateGroupsDialog(page)
    await expect(dialog.getByRole('spinbutton', { name: 'Cantidad de grupos' })).toHaveValue('2')
    await expect(dialog.getByText('4 jugadores · 2 grupos')).toBeVisible()
    await expect(dialog.getByText('Distribución estimada: 2 y 2 jugadores')).toBeVisible()
    await confirmGenerateGroups(dialog)

    for (const groupName of ['Grupo A', 'Grupo B']) {
      const row = page.getByRole('row').filter({ hasText: groupName })
      await expect(row.getByRole('cell').nth(1)).toHaveText('2')
      await expect(row.getByRole('cell').nth(2)).toHaveText('0/1')
    }

    await expectStructure({ groups: 2, entries: 4, origins: 0 })
    const generated = await readTeamCompetitionState(TOURNAMENT, COMPETITION)
    expect(generated.groups).toHaveLength(2)
    expect(generated.groups.every((group) => group.entries.length === 2)).toBe(true)
    expect(generated.team_ties).toHaveLength(2)
    expect(generated.team_ties.every((tie) => tie.format_name === 'Copa 5')).toBe(true)
    expect(generated.team_ties.every((tie) => tie.rubbers.length === 5)).toBe(true)
  })

  const groups = {}

  await phase('partidos de grupo', async () => {
    for (const [groupName, mode] of [
      ['Grupo A', 'sweep'],
      ['Grupo B', 'full'],
    ]) {
      await page.getByRole('row').filter({ hasText: groupName }).getByRole('link', { name: 'Ver enfrentamientos' }).click()
      await expect(page.getByRole('heading', { name: new RegExp(groupName) })).toBeVisible()
      await expect(page.getByText(/2 equipos · 1 enfrentamiento/)).toBeVisible()
      groups[groupName] = await playGroup(page, { mode })

      if (groups[groupName].duplicateAllowed !== null) {
        duplicateDoublesAllowed = groups[groupName].duplicateAllowed
      }

      await backToCompetition(page, COMPETITION)
    }

    console.error(`S4 composición: ${JSON.stringify(groups)}`)
    await test.info().attach('grupos.json', {
      body: JSON.stringify(groups, null, 2),
      contentType: 'application/json',
    })

    await openSection(page, /Fase de grupos/)
    await expect(page.getByText('Posiciones definidas')).toHaveCount(2)
    await expect(page.getByText('Desempate')).toHaveCount(0)
    await expect(page.getByText('Lista para generar llave', { exact: true })).toBeVisible()
    await expectStructure({ groups: 2, entries: 4, origins: 0 })
  })

  plan = planFromGroups(groups['Grupo A'].names, groups['Grupo B'].names)
  expect(plan.final.winner).toBe(CHAMPION)

  await phase('llave', async () => {
    await openBracketGeneration(page, COMPETITION)
    await generateBracket(page)
    await expect(summaryValue(page, 'Tamaño')).toHaveText('2')
    await expect(summaryValue(page, 'Pases directos')).toHaveText('0')
    await expect(summaryValue(page, 'Ronda inicial')).toHaveText('Final')
    await expect(summaryValue(page, 'Enfrentamientos')).toHaveText('1')
    await expect(summaryValue(page, 'Clasifican por grupo')).toHaveText('1')
    await expect(page.getByRole('heading', { name: 'Final', exact: true }).first()).toBeVisible()
    await expect(page.getByText('Enfrentamiento por tercer puesto', { exact: true })).toHaveCount(0)
    await expect(page.getByText('Partido por tercer puesto', { exact: true })).toHaveCount(0)
    await expect(page.getByText('3.º puesto', { exact: true })).toHaveCount(0)
    await expect(page.getByText('4.º puesto', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Semifinal', exact: true })).toHaveCount(0)

    const article = bracketArticle(page, plan.final.winner, plan.final.loser)
    await expect(article).toHaveCount(1)
    await expectOrigins(article, plan.final.origins)

    for (const name of plan.eliminated) {
      await expect(page.getByText(name, { exact: true })).toHaveCount(0)
    }

    await expectStructure({ groups: 2, entries: 4, origins: 2 })
    const bracketed = await readTeamCompetitionState(TOURNAMENT, COMPETITION)
    expect(bracketed.origins).toEqual(expectedOrigins(plan))
    expect(bracketed.team_ties.filter((tie) => tie.stage === 'bracket')).toHaveLength(1)
  })

  await phase('final', async () => {
    await playFinal(page, plan.final)
    await expect(page.getByText('Enfrentamiento por tercer puesto', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Generar siguiente ronda' })).toHaveCount(0)

    const champion = podiumCard(page, 'Campeón')
    await expect(champion).toContainText(plan.final.winner)
    await expect(champion).toContainText(plan.final.origins[plan.final.winner])
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.loser)
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.origins[plan.final.loser])
    await expectStructure({ groups: 2, entries: 4, origins: 2 })
  })

  await phase('clasificación final', async () => {
    await backToCompetitionDetail(page, COMPETITION)
    await expect(page.getByText('Finalizada', { exact: true })).toBeVisible()

    const champion = page.locator('article').filter({ hasText: '🏆 Campeón' })
    await expect(champion).toContainText(plan.final.winner)
    const runnerUp = page.locator('article').filter({ hasText: 'Subcampeón' })
    await expect(runnerUp).toContainText(plan.final.loser)
    await expect(page.locator('article').filter({ hasText: '🥉 3.º puesto' })).toHaveCount(0)
    await expect(page.locator('article').filter({ hasText: '4.º puesto' })).toHaveCount(0)

    beforeClose = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(beforeClose.tournament_status).toBe('draft')
    expectClassification(beforeClose.standings, plan)
    beforeCloseState = await readTeamCompetitionState(TOURNAMENT, COMPETITION)
    expectMembers(beforeCloseState)
    expectCompletedTies(beforeCloseState, groups, plan)
    await expectStructure({ groups: 2, entries: 4, origins: 2 })
  })

  await phase('cierre', async () => {
    await backToTournament(page, TOURNAMENT)
    const dialog = await openCloseTournamentDialog(page)
    await expect(dialog.getByText(`Campeón: ${plan.final.winner}`)).toBeVisible()
    await expect(dialog.getByText(`Subcampeón: ${plan.final.loser}`)).toBeVisible()
    await expect(dialog.getByText(/3\.º puesto:/)).toHaveCount(0)
    await confirmCloseTournament(dialog)
    await expectTournamentClosed(page)

    const results = page.locator('article').filter({ hasText: COMPETITION })
    await expect(results).toContainText(`Campeón: ${plan.final.winner}`)
    await expect(results).toContainText(`Subcampeón: ${plan.final.loser}`)
    await expect(results.getByText(/3\.º puesto:/)).toHaveCount(0)

    const afterClose = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(afterClose.tournament_status).toBe('finished')
    expectClassification(afterClose.standings, plan)
    expect(afterClose.standings).toEqual(beforeClose.standings)

    const afterCloseState = await readTeamCompetitionState(TOURNAMENT, COMPETITION)
    expect(afterCloseState.tournament_status).toBe('finished')
    expect(sportingState(afterCloseState)).toEqual(sportingState(beforeCloseState))
    expectCompletedTies(afterCloseState, groups, plan)
    await expectStructure({ groups: 2, entries: 4, origins: 2 })

    const catalog = await listTournaments()
    expect(catalog.names).toContain(TOURNAMENT)
    expect(catalog.names).not.toContain('S1 Singles')
    expect(catalog.names).not.toContain('S2 Singles')
    expect(catalog.names).not.toContain('S3 Dobles')
  })

  await phase('persistencia', async () => {
    await openCompetitionByName(page, COMPETITION)
    await expect(page.getByText('Finalizada', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Editar competencia' })).toHaveCount(0)
    await expect(page.locator('article').filter({ hasText: '🏆 Campeón' })).toContainText(plan.final.winner)
    await expect(page.locator('article').filter({ hasText: 'Subcampeón' })).toContainText(plan.final.loser)
    postCloseActions.push(...(await collectWriteActions(page, 'detalle de competencia')))

    await openSection(page, /Check-in/)
    postCloseActions.push(...(await collectWriteActions(page, 'check-in')))

    await openSection(page, /Llave eliminatoria/)
    await page.getByRole('link', { name: 'Ver llave', exact: true }).click()
    await expect(page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${COMPETITION}`) })).toBeVisible()
    await expect(podiumCard(page, 'Campeón')).toContainText(plan.final.winner)
    await expect(podiumCard(page, 'Campeón')).toContainText(plan.final.origins[plan.final.winner])
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.loser)
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.origins[plan.final.loser])
    postCloseActions.push(...(await collectWriteActions(page, 'llave')))

    const article = bracketArticle(page, plan.final.winner, plan.final.loser)
    await article.locator('details summary').click()
    await article.getByRole('link', { name: 'Ver enfrentamiento' }).click()
    await expect(page.getByText(`Ganador: ${plan.final.winner}`)).toBeVisible()
    postCloseActions.push(...(await collectWriteActions(page, 'enfrentamiento de la final')))

    await page.getByRole('button', { name: 'Volver a la llave' }).click()
    await backToCompetitionDetail(page, COMPETITION)
    await openSection(page, /Fase de grupos/)
    await page.getByRole('row').filter({ hasText: 'Grupo A' }).getByRole('link', { name: 'Abrir grupo' }).click()
    await expect(page.getByRole('heading', { name: /Grupo A/ })).toBeVisible()
    await expect(page.getByText(/2 equipos · 1 enfrentamiento · 1 finalizado/)).toBeVisible()
    postCloseActions.push(...(await collectWriteActions(page, 'grupo A')))
    await openGroupTie(page)
    await expect(page.getByText(`Ganador: ${groups['Grupo A'].first}`)).toBeVisible()
    await expectTeamStandingsAfterReturn(page)
    postCloseActions.push(...(await collectWriteActions(page, 'enfrentamiento del grupo A')))

    const uniqueActions = [...new Set(postCloseActions)]
    console.error(`S4 acciones visibles tras el cierre: ${JSON.stringify(uniqueActions)}`)
    console.error(`S4 selección duplicada en dobles permitida por la UI: ${duplicateDoublesAllowed}`)
    await test.info().attach('acciones-tras-cierre.json', {
      body: JSON.stringify(
        {
          write_actions: uniqueActions,
          doubles_duplicate_selection_allowed: duplicateDoublesAllowed,
        },
        null,
        2,
      ),
      contentType: 'application/json',
    })
  })

  await finish()

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})

async function expectTeamStandingsAfterReturn(page) {
  await page.getByRole('button', { name: 'Volver al grupo' }).click()
  await expect(page.getByRole('heading', { name: /Grupo A/ })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Equipo' })).toBeVisible()
}
