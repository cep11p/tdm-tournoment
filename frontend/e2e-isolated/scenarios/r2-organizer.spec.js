import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { authorizationArtifacts } from '../support/authorizationArtifacts.js'
import { expect, test } from '../support/authorizationFixture.js'
import { apiRequest, collectionData } from '../support/apiSession.js'
import { DEMO_NAMES, resolveDemoCatalog, uniqueMatch } from '../support/demoCatalog.js'
import { PLAYERS } from '../support/directKnockout.js'
import {
  assertUnchanged,
  rankingsSnapshot,
  sportingSnapshot,
  structureSnapshot,
  tournamentCatalogSnapshot,
} from '../support/persistence.js'
import { loginAsRole } from '../support/roleAuth.js'
import { listTournaments } from '../support/reset.js'
import { closeRecordedGroupResult, saveStraightSets } from '../support/resultsUi.js'
import {
  backToCompetition,
  competitionRow,
  openCompetitionByName,
  openTournamentByName,
  tournamentRow,
} from '../support/navigation.js'
import {
  confirmGenerateGroups,
  confirmSinglesRegistration,
  createTournament,
  fillCompetitionBasics,
  fillCompetitionForm,
  fillCompetitionRules,
  findSinglesPlayerRow,
  generateBracket,
  markAllPresent,
  openBracketGeneration,
  openCreateCompetitionDialog,
  openGenerateGroupsDialog,
  openSinglesRegistration,
  saveCompetition,
} from '../support/tournamentFlow.js'
import { createPhaseTimer } from '../support/timing.js'
import {
  DEFAULT_LOCATION,
  executionDate,
  openSection,
  resultDialog,
  summaryValue,
} from '../support/ui.js'

test.use({
  ...authorizationArtifacts,
  video: 'off',
})

const TOURNAMENT = 'R2 Organizador'
const GROUPS_COMPETITION = 'R2 Singles'
const BRACKET_COMPETITION = 'R2 Directa'
const R1_TOURNAMENT = 'R1 Admin'
const R1_RANKING = 'R1 Ranking'
const R1_RATING_SYSTEM = 'R1 Sistema'
const REJECTED_RANKING = 'R2 Ranking prohibido'

function apiResponse(page, method, pathname) {
  return page.waitForResponse((response) => {
    if (response.request().method() !== method) {
      return false
    }

    try {
      return new URL(response.url()).pathname === pathname
    } catch {
      return false
    }
  })
}

function nav(page) {
  return page.getByRole('complementary').getByRole('navigation').getByRole('link')
}

function playerName(player) {
  return `${player?.first_name ?? ''} ${player?.last_name ?? ''}`.trim()
}

function matchupOf(game) {
  return `${playerName(game.player1)} vs ${playerName(game.player2)}`
}

function setsOf(game) {
  return [...(game.sets ?? [])]
    .sort((left, right) => left.set_number - right.set_number)
    .map((set) => ({
      player1_score: set.player1_score,
      player2_score: set.player2_score,
    }))
}

async function openNav(page, label, heading) {
  await nav(page).filter({ hasText: label }).click()
  await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
}

async function revealGroupGame(page, game) {
  if (game.group_round != null) {
    const summary = page.locator('summary').filter({ hasText: `Ronda ${game.group_round}` })
    const details = summary.locator('xpath=ancestor::details[1]')
    if ((await details.getAttribute('open')) === null) {
      await summary.click()
    }
  }

  const card = page.locator('li').filter({ hasText: matchupOf(game) })
  await expect(card).toHaveCount(1)
  await expect(card).toBeVisible()
  return card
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

async function registerPlayers(page, competitionName, players) {
  const dialog = await openSinglesRegistration(page, competitionName)

  for (const player of players) {
    const row = await findSinglesPlayerRow(dialog, player)
    await row.getByRole('checkbox').check()
  }

  await expect(dialog.getByText(`${players.length} seleccionados`)).toBeVisible()
  await confirmSinglesRegistration(dialog)

  for (const player of players) {
    await expect(page.getByText(player, { exact: true })).toBeVisible()
  }
}

async function expectForbidden(page, path) {
  await page.goto(path)
  await expect(page).toHaveURL(/\/forbidden/)
  await expect(page.getByRole('heading', { name: 'Acceso denegado', exact: true })).toBeVisible()
  await expect(page.getByText('No tenés permiso para acceder a esta sección.')).toBeVisible()
}

test('R2: autorización del organizador', async ({ page, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const { phase, finish } = createPhaseTimer('R2')
  const date = executionDate()
  let demo = null
  let createdTournament = null
  let groupsCompetition = null
  let bracketCompetition = null

  await phase('sesión', async () => {
    const profile = await loginAsRole(page, 'organizer')
    expect(profile?.capabilities?.table_allocation_enabled).toBe(false)
    await expect(page.getByRole('link', { name: 'Mesas en juego', exact: true })).toHaveCount(0)

    const tournaments = await listTournaments()
    expect(tournaments.database).toBe('tdm_e2e')
    expect(tournaments.names).not.toContain(R1_TOURNAMENT)
    expect(tournaments.names).toContain(DEMO_NAMES.activeTournament)

    const rankings = await rankingsSnapshot(page)
    expect(rankings.some((item) => item.name === R1_RANKING)).toBe(false)
    expect(rankings.some((item) => item.name === DEMO_NAMES.singlesRanking)).toBe(true)
  })

  await phase('crear torneo', async () => {
    await openNav(page, 'Torneos', 'Torneos')
    await expect(page.getByText(R1_TOURNAMENT)).toHaveCount(0)

    const created = apiResponse(page, 'POST', '/api/v1/tournaments')
    await createTournament(page, { name: TOURNAMENT, location: DEFAULT_LOCATION, date })
    expect((await created).status()).toBe(201)
    await expect(page.getByText('Torneo creado correctamente.')).toBeVisible()
    await expect(tournamentRow(page, TOURNAMENT)).toContainText('Borrador')

    const catalog = await listTournaments()
    expect(catalog.names).toContain(TOURNAMENT)
    createdTournament = await tournamentByName(page, TOURNAMENT)
    await openTournamentByName(page, TOURNAMENT)
  })

  await phase('crear competencia', async () => {
    const dialog = await openCreateCompetitionDialog(page)
    await fillCompetitionForm(dialog, {
      name: GROUPS_COMPETITION,
      category: 'Libre',
      type: 'singles',
      format: 'groups_knockout',
      pointsPerSet: '11',
      qualifiedPerGroup: '2',
      thirdPlace: 'playoff',
      bestOf: { groupStage: '3', knockoutStage: '3', semifinal: '3', final: '3' },
    })

    const created = apiResponse(
      page,
      'POST',
      `/api/v1/tournaments/${createdTournament.id}/competitions`,
    )
    await saveCompetition(dialog)
    expect((await created).status()).toBe(201)

    const row = competitionRow(page, GROUPS_COMPETITION)
    await expect(row).toContainText('Sin grupos')
    groupsCompetition = await competitionByName(page, createdTournament.id, GROUPS_COMPETITION)
    await openCompetitionByName(page, GROUPS_COMPETITION)
    await expect(page.getByText('Libre · Individual')).toBeVisible()
  })

  await phase('inscripciones', async () => {
    const registered = page.waitForResponse((response) => {
      if (response.request().method() !== 'POST') {
        return false
      }

      try {
        return new URL(response.url()).pathname === `/api/v1/competitions/${groupsCompetition.id}/registrations/bulk`
      } catch {
        return false
      }
    })
    await registerPlayers(page, GROUPS_COMPETITION, PLAYERS)
    expect((await registered).status()).toBe(200)

    const state = await sportingSnapshot(TOURNAMENT, GROUPS_COMPETITION)
    expect(state.entries).toHaveLength(PLAYERS.length)
    for (const player of PLAYERS) {
      expect(state.entries.some((entry) => entry.display_name === player || entry.members.some((member) => member.display_name === player))).toBe(true)
    }
  })

  await phase('acreditaciones', async () => {
    await backToCompetition(page, GROUPS_COMPETITION)
    await openSection(page, /Check-in/)
    const checkedIn = apiResponse(page, 'POST', `/api/v1/competitions/${groupsCompetition.id}/check-in/bulk`)
    await markAllPresent(page)
    expect((await checkedIn).status()).toBe(200)
    await expect(page.getByText('Presente', { exact: true })).toHaveCount(PLAYERS.length)

    const state = await sportingSnapshot(TOURNAMENT, GROUPS_COMPETITION)
    expect(state.members.every((member) => member.checked_in)).toBe(true)
  })

  await phase('grupos', async () => {
    const dialog = await openGenerateGroupsDialog(page)
    const generated = apiResponse(
      page,
      'POST',
      `/api/v1/competitions/${groupsCompetition.id}/groups/random-generate`,
    )
    await confirmGenerateGroups(dialog)
    expect((await generated).status()).toBe(201)
    await expect(page.getByRole('row').filter({ hasText: 'Grupo A' })).toHaveCount(1)

    const structure = await structureSnapshot(TOURNAMENT, GROUPS_COMPETITION)
    expect(structure.groups_count).toBeGreaterThan(0)
    expect(structure.group_games_count).toBeGreaterThan(0)
  })

  await phase('registrar resultado', async () => {
    demo = await resolveDemoCatalog(page)
    const pendingResponse = await apiRequest(page, {
      path: `/games/${demo.pendingGame.id}`,
      expectedStatus: 200,
    })
    const pendingGame = pendingResponse.body?.data ?? pendingResponse.body
    expect(pendingGame.status).toBe('pending')

    await openNav(page, 'Torneos', 'Torneos')
    await openTournamentByName(page, DEMO_NAMES.activeTournament)
    await openCompetitionByName(page, DEMO_NAMES.groupsInProgressCompetition)
    await openSection(page, /Fase de grupos/)
    await page.getByRole('row').filter({ hasText: DEMO_NAMES.groupA }).getByRole('link', { name: 'Ver partidos' }).click()
    await expect(page.getByRole('heading', { name: new RegExp(DEMO_NAMES.groupA) })).toBeVisible()

    const card = await revealGroupGame(page, pendingGame)
    await card.getByRole('button', { name: 'Cargar resultado' }).click()

    const dialog = resultDialog(page)
    await expect(dialog).toBeVisible()
    const recordedLabel = matchupOf(pendingGame)
    await expect(dialog.getByText(recordedLabel, { exact: true })).toBeVisible()
    const winner = playerName(pendingGame.player1)
    const recorded = page.waitForResponse((response) => {
      if (response.request().method() !== 'POST') {
        return false
      }

      try {
        return new URL(response.url()).pathname === `/api/v1/games/${pendingGame.id}/sets`
      } catch {
        return false
      }
    })
    await saveStraightSets(dialog, winner)
    expect((await recorded).status()).toBe(200)
    await expect(dialog.getByText('Resultado registrado correctamente.')).toBeVisible()
    await expect
      .poll(async () => {
        if (await dialog.getByText('Este partido ya tiene resultado').isVisible()) {
          return 'finished'
        }

        const label = (await dialog.getByText(/ vs /).first().innerText()).trim()
        return label !== recordedLabel ? 'advanced' : 'waiting'
      })
      .not.toBe('waiting')

    if (await dialog.getByText('Este partido ya tiene resultado').isVisible()) {
      await closeRecordedGroupResult(dialog)
    } else {
      await dialog.getByRole('button', { name: 'Cancelar' }).click()
      await expect(dialog).toBeHidden()
    }

    const afterResponse = await apiRequest(page, {
      path: `/games/${pendingGame.id}`,
      expectedStatus: 200,
    })
    const afterGame = afterResponse.body?.data ?? afterResponse.body
    expect(afterGame.status).toBe('finished')
    expect(afterGame.sets.length).toBeGreaterThan(0)
  })

  await phase('generar llave', async () => {
    await openNav(page, 'Torneos', 'Torneos')
    await openTournamentByName(page, TOURNAMENT)

    const dialog = await openCreateCompetitionDialog(page)
    await fillCompetitionBasics(dialog, { name: BRACKET_COMPETITION, category: 'Libre', type: 'singles' })
    await dialog.locator('#competition-format').selectOption('knockout_direct')
    await fillCompetitionRules(dialog, {
      format: 'knockout_direct',
      pointsPerSet: '11',
      thirdPlace: 'playoff',
      bestOf: { knockoutStage: '3', semifinal: '3', final: '3' },
    })
    const created = apiResponse(
      page,
      'POST',
      `/api/v1/tournaments/${createdTournament.id}/competitions`,
    )
    await saveCompetition(dialog)
    expect((await created).status()).toBe(201)
    bracketCompetition = await competitionByName(page, createdTournament.id, BRACKET_COMPETITION)

    await openCompetitionByName(page, BRACKET_COMPETITION)
    await registerPlayers(page, BRACKET_COMPETITION, PLAYERS)
    await backToCompetition(page, BRACKET_COMPETITION)
    await openSection(page, /Check-in/)
    await markAllPresent(page)
    await expect(page.getByText('Presente', { exact: true })).toHaveCount(PLAYERS.length)
    await expect(page.getByText('Lista para generar llave', { exact: true })).toBeVisible()

    await openSection(page, /Llave eliminatoria/)
    await openBracketGeneration(page, BRACKET_COMPETITION)
    const generated = apiResponse(page, 'POST', `/api/v1/competitions/${bracketCompetition.id}/bracket`)
    await generateBracket(page)
    expect((await generated).status()).toBe(201)
    await expect(summaryValue(page, 'Tamaño')).toHaveText('4')
    await expect(page.getByRole('heading', { name: 'Semifinal', exact: true }).first()).toBeVisible()

    const structure = await structureSnapshot(TOURNAMENT, BRACKET_COMPETITION)
    expect(structure.bracket_games_count).toBeGreaterThan(0)
  })

  await phase('restricciones de UI', async () => {
    await expect(nav(page).filter({ hasText: 'Auditoría' })).toHaveCount(0)
    await expect(nav(page).filter({ hasText: 'Sistemas de rating' })).toHaveCount(0)

    await openNav(page, 'Rankings', 'Rankings')
    await expect(page.getByRole('button', { name: 'Nuevo ranking' })).toHaveCount(0)
    await expect(page.getByText(R1_RANKING)).toHaveCount(0)
    await expect(page.getByText(R1_RATING_SYSTEM)).toHaveCount(0)

    demo = demo ?? (await resolveDemoCatalog(page))
    const rankingRow = page.getByRole('row').filter({
      has: page.getByText(DEMO_NAMES.singlesRanking, { exact: true }),
    })
    await rankingRow.getByRole('link', { name: 'Ver ranking' }).click()
    await expect(page.getByRole('heading', { name: DEMO_NAMES.singlesRanking, exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Administrar reglas' })).toHaveCount(0)

    const originalResponse = await apiRequest(page, {
      path: `/games/${demo.correctableGame.id}`,
      expectedStatus: 200,
    })
    const originalGame = originalResponse.body?.data ?? originalResponse.body

    await openNav(page, 'Torneos', 'Torneos')
    await openTournamentByName(page, DEMO_NAMES.activeTournament)
    await openCompetitionByName(page, DEMO_NAMES.groupsInProgressCompetition)
    await openSection(page, /Fase de grupos/)
    await page.getByRole('row').filter({ hasText: DEMO_NAMES.groupA }).getByRole('link', { name: 'Ver partidos' }).click()
    await expect(page.getByRole('heading', { name: new RegExp(DEMO_NAMES.groupA) })).toBeVisible()

    const card = await revealGroupGame(page, originalGame)
    await card.getByRole('link', { name: 'Ver detalle' }).click()
    await expect(page.getByRole('heading', { name: matchupOf(originalGame), exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Corregir resultado' })).toHaveCount(0)

    await expectForbidden(page, '/audit-logs')
    await expectForbidden(page, '/rating-systems')
    await expectForbidden(page, `/rankings/${demo.rankings.singles.id}/rules`)
  })

  await phase('autorización del backend', async () => {
    demo = demo ?? (await resolveDemoCatalog(page))
    const beforeRankings = await rankingsSnapshot(page)
    const beforeCatalog = await tournamentCatalogSnapshot()
    const beforeSporting = await sportingSnapshot(
      DEMO_NAMES.activeTournament,
      DEMO_NAMES.groupsInProgressCompetition,
    )
    const beforeGameResponse = await apiRequest(page, {
      path: `/games/${demo.correctableGame.id}`,
      expectedStatus: 200,
    })
    const beforeGame = beforeGameResponse.body?.data ?? beforeGameResponse.body
    expect(beforeGame.status).toBe('finished')
    expect(beforeGame.sets.length).toBeGreaterThan(0)
    expect(demo.activeTournament.status).not.toBe('finished')

    await apiRequest(page, { path: '/audit-logs', expectedStatus: 403 })
    await apiRequest(page, { path: '/rating-systems', expectedStatus: 403 })
    await apiRequest(page, {
      method: 'POST',
      path: '/rankings',
      data: {
        name: REJECTED_RANKING,
        competition_type: 'singles',
        season: '2028',
        active: false,
        category_id: null,
      },
      expectedStatus: 403,
    })
    await apiRequest(page, {
      method: 'POST',
      path: `/games/${demo.correctableGame.id}/corrections`,
      data: {
        reason: 'Intento de corrección sin permiso de organizador',
        sets: setsOf(beforeGame),
      },
      expectedStatus: 403,
    })

    assertUnchanged(beforeRankings, await rankingsSnapshot(page), 'los rankings')
    assertUnchanged(beforeCatalog, await tournamentCatalogSnapshot(), 'el catálogo de torneos')
    assertUnchanged(
      beforeSporting,
      await sportingSnapshot(DEMO_NAMES.activeTournament, DEMO_NAMES.groupsInProgressCompetition),
      'el estado deportivo de grupos en progreso',
    )

    const afterGameResponse = await apiRequest(page, {
      path: `/games/${demo.correctableGame.id}`,
      expectedStatus: 200,
    })
    const afterGame = afterGameResponse.body?.data ?? afterGameResponse.body
    assertUnchanged(
      {
        status: beforeGame.status,
        winner_entry_id: beforeGame.winner_entry_id,
        sets: setsOf(beforeGame),
        updated_at: beforeGame.updated_at,
      },
      {
        status: afterGame.status,
        winner_entry_id: afterGame.winner_entry_id,
        sets: setsOf(afterGame),
        updated_at: afterGame.updated_at,
      },
      'el partido corregible',
    )

    const afterRankings = await rankingsSnapshot(page)
    expect(afterRankings.some((item) => item.name === REJECTED_RANKING)).toBe(false)
  })

  await finish()

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})
