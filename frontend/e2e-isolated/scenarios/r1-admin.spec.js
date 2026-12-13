import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { authorizationArtifacts } from '../support/authorizationArtifacts.js'
import { expect, test } from '../support/authorizationFixture.js'
import { apiRequest, collectionData, publicApiRequest } from '../support/apiSession.js'
import { DEMO_NAMES, resolveDemoCatalog } from '../support/demoCatalog.js'
import {
  rankingsSnapshot,
  sportingSnapshot,
  tournamentCatalogSnapshot,
} from '../support/persistence.js'
import { loginAsRole } from '../support/roleAuth.js'
import { listTournaments } from '../support/reset.js'
import {
  openCompetitionByName,
  openTournamentByName,
  tournamentRow,
} from '../support/navigation.js'
import { createTournament } from '../support/tournamentFlow.js'
import { createPhaseTimer } from '../support/timing.js'
import { DEFAULT_LOCATION, executionDate, openSection, resultDialog } from '../support/ui.js'

test.use({
  ...authorizationArtifacts,
  video: 'off',
})

const TOURNAMENT = 'R1 Admin'
const RATING_SYSTEM = 'R1 Sistema'
const RANKING = 'R1 Ranking'
const CORRECTION_REASON = 'Corrección E2E de marcadores del administrador'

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

function tweakSet(set) {
  const player1Wins = set.player1_score > set.player2_score
  let winner = Math.max(set.player1_score, set.player2_score)
  let loser = Math.min(set.player1_score, set.player2_score)

  if (winner === 11) {
    loser = loser > 0 ? loser - 1 : 1
  } else {
    winner += 1
    loser += 1
  }

  return player1Wins
    ? { player1_score: winner, player2_score: loser }
    : { player1_score: loser, player2_score: winner }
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

test('R1: autorización del administrador', async ({ page, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const { phase, finish } = createPhaseTimer('R1')
  const date = executionDate()
  let catalog = null
  let originalGame = null
  let originalSporting = null
  let correctedSets = null

  await phase('sesión', async () => {
    const profile = await loginAsRole(page, 'admin')
    expect(profile?.capabilities?.table_allocation_enabled).toBe(false)
    await expect(page.getByRole('link', { name: 'Mesas en juego', exact: true })).toHaveCount(0)
  })

  await phase('navegación', async () => {
    await expect(nav(page).filter({ hasText: 'Torneos' })).toBeVisible()
    await expect(nav(page).filter({ hasText: 'Jugadores' })).toBeVisible()
    await expect(nav(page).filter({ hasText: 'Rankings' })).toBeVisible()
    await expect(nav(page).filter({ hasText: 'Sistemas de rating' })).toBeVisible()
    await expect(nav(page).filter({ hasText: 'Auditoría' })).toBeVisible()

    await openNav(page, 'Torneos', 'Torneos')
    await expect(page).toHaveURL(/\/tournaments$/)
    await expect(tournamentRow(page, DEMO_NAMES.activeTournament)).toHaveCount(1)

    await openNav(page, 'Jugadores', 'Jugadores')
    await expect(page).toHaveURL(/\/players$/)
    await page.getByLabel('Buscar jugador').fill('Perez')
    await page.getByRole('button', { name: 'Buscar', exact: true }).click()
    await expect(page.getByRole('cell', { name: 'Carlos Perez', exact: true })).toBeVisible()

    await openNav(page, 'Rankings', 'Rankings')
    await expect(page).toHaveURL(/\/rankings$/)
    await expect(page.getByText(DEMO_NAMES.singlesRanking, { exact: true })).toBeVisible()

    await openNav(page, 'Sistemas de rating', 'Sistemas de rating')
    await expect(page).toHaveURL(/\/rating-systems$/)

    await openNav(page, 'Auditoría', 'Auditoría')
    await expect(page).toHaveURL(/\/audit-logs$/)
  })

  await phase('auditoría', async () => {
    await openNav(page, 'Auditoría', 'Auditoría')
    const listed = apiResponse(page, 'GET', '/api/v1/audit-logs')
    await page.getByRole('button', { name: 'Filtrar' }).click()
    const listResponse = await listed
    expect(listResponse.status()).toBe(200)
    expect(new URL(listResponse.url()).port).toBe('8081')

    await expect(page.getByRole('button', { name: 'Ver detalle' }).first()).toBeVisible()
    await expect(page.getByText('Todavía no hay actividades registradas.')).toHaveCount(0)

    const detail = page.waitForResponse((response) => {
      if (response.request().method() !== 'GET') {
        return false
      }

      try {
        return /^\/api\/v1\/audit-logs\/\d+$/.test(new URL(response.url()).pathname)
      } catch {
        return false
      }
    })

    await page.getByRole('button', { name: 'Ver detalle' }).first().click()
    const detailResponse = await detail
    expect(detailResponse.status()).toBe(200)

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('Información general')).toBeVisible()
    await dialog.getByRole('button', { name: 'Cerrar' }).click()
    await expect(dialog).toBeHidden()
  })

  await phase('sistemas de rating', async () => {
    const listed = apiResponse(page, 'GET', '/api/v1/rating-systems')
    await openNav(page, 'Sistemas de rating', 'Sistemas de rating')
    expect((await listed).status()).toBe(200)

    await page.getByRole('button', { name: 'Nuevo sistema de rating' }).click()
    const dialog = page.getByRole('dialog', { name: 'Nuevo sistema de rating' })
    await expect(dialog).toBeVisible()
    await dialog.getByLabel('Nombre').fill(RATING_SYSTEM)
    await dialog.getByLabel('Descripción').fill('Sistema creado por el administrador E2E')

    const created = apiResponse(page, 'POST', '/api/v1/rating-systems')
    await dialog.getByRole('button', { name: 'Crear sistema' }).click()
    const createdResponse = await created
    expect(createdResponse.status()).toBe(201)
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Sistema de rating creado correctamente.')).toBeVisible()
    await expect(page.getByRole('cell', { name: RATING_SYSTEM, exact: true })).toBeVisible()

    const persisted = await apiRequest(page, { path: '/rating-systems', expectedStatus: 200 })
    expect(collectionData(persisted.body).some((item) => item.name === RATING_SYSTEM)).toBe(true)
  })

  await phase('rankings', async () => {
    await openNav(page, 'Rankings', 'Rankings')
    await expect(page.getByRole('button', { name: 'Nuevo ranking' })).toBeVisible()

    await page.getByRole('button', { name: 'Nuevo ranking' }).click()
    const dialog = page.getByRole('dialog', { name: 'Nuevo ranking' })
    await expect(dialog).toBeVisible()
    await dialog.getByLabel('Nombre').fill(RANKING)
    await dialog.getByLabel('Temporada').fill('2027')

    const created = apiResponse(page, 'POST', '/api/v1/rankings')
    await dialog.getByRole('button', { name: 'Crear ranking' }).click()
    const createdResponse = await created
    expect(createdResponse.status()).toBe(201)
    const createdBody = await createdResponse.json()
    const rankingId = createdBody?.data?.id
    expect(rankingId).toBeTruthy()

    await expect(page.getByRole('heading', { name: 'Reglas de puntuación', exact: true })).toBeVisible()
    await expect(page.getByRole('paragraph').filter({ hasText: RANKING })).toBeVisible()

    const persisted = await rankingsSnapshot()
    expect(persisted.some((item) => item.name === RANKING && item.season === '2027')).toBe(true)

    await openNav(page, 'Rankings', 'Rankings')
    const row = page.getByRole('row').filter({ has: page.getByText(RANKING, { exact: true }) })
    await expect(row).toHaveCount(1)
    await row.getByRole('link', { name: 'Ver ranking' }).click()
    await expect(page.getByRole('heading', { name: RANKING, exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Administrar reglas' })).toBeVisible()
    await page.getByRole('link', { name: 'Administrar reglas' }).click()
    await expect(page.getByRole('heading', { name: 'Reglas de puntuación', exact: true })).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/rankings/${rankingId}/rules`))
  })

  await phase('corrección de resultados', async () => {
    catalog = await resolveDemoCatalog()
    expect(catalog.activeTournament.status).not.toBe('finished')
    expect(catalog.correctableGame.status).toBe('finished')
    expect(catalog.correctableGame.is_bye).not.toBe(true)

    const originalResponse = await publicApiRequest({
      path: `/games/${catalog.correctableGame.id}`,
      expectedStatus: 200,
    })
    originalGame = originalResponse.body?.data ?? originalResponse.body
    expect(originalGame.status).toBe('finished')
    expect(originalGame.sets?.length).toBeGreaterThan(0)
    originalSporting = await sportingSnapshot(
      DEMO_NAMES.activeTournament,
      DEMO_NAMES.groupsInProgressCompetition,
    )
    correctedSets = setsOf(originalGame).map((set) => tweakSet(set))

    await openNav(page, 'Torneos', 'Torneos')
    await openTournamentByName(page, DEMO_NAMES.activeTournament)
    await openCompetitionByName(page, DEMO_NAMES.groupsInProgressCompetition)
    await openSection(page, /Fase de grupos/)
    await page.getByRole('row').filter({ hasText: DEMO_NAMES.groupA }).getByRole('link', { name: 'Ver partidos' }).click()
    await expect(page.getByRole('heading', { name: new RegExp(DEMO_NAMES.groupA) })).toBeVisible()

    const card = await revealGroupGame(page, originalGame)
    await card.getByRole('link', { name: 'Ver detalle' }).click()
    await expect(page.getByRole('button', { name: 'Corregir resultado' })).toBeVisible()

    const winnerLabel = originalGame.winner_entry_id === originalGame.side1?.competition_entry_id
      ? originalGame.side1?.display_name
      : originalGame.side2?.display_name
    await expect(page.getByText(`Ganador: ${winnerLabel}`)).toBeVisible()

    await page.getByRole('button', { name: 'Corregir resultado' }).click()
    const dialog = page.getByRole('dialog', { name: 'Corregir resultado' })
    await expect(dialog).toBeVisible()

    const inputs = dialog.locator('input[type="number"]')
    for (let index = 0; index < correctedSets.length; index += 1) {
      await inputs.nth(index * 2).fill(String(correctedSets[index].player1_score))
      await inputs.nth(index * 2 + 1).fill(String(correctedSets[index].player2_score))
    }

    await dialog.locator('#correction-reason').fill(CORRECTION_REASON)
    await dialog.getByRole('checkbox', { name: /reemplazará el resultado completo/ }).check()

    const corrected = apiResponse(page, 'POST', `/api/v1/games/${originalGame.id}/corrections`)
    await dialog.getByRole('button', { name: 'Confirmar corrección' }).click()
    expect((await corrected).status()).toBe(200)
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Resultado corregido correctamente.')).toBeVisible()
    await expect(page.getByText(`Ganador: ${winnerLabel}`)).toBeVisible()

    const afterResponse = await publicApiRequest({
      path: `/games/${originalGame.id}`,
      expectedStatus: 200,
    })
    const afterGame = afterResponse.body?.data ?? afterResponse.body
    expect(afterGame.status).toBe('finished')
    expect(afterGame.winner_entry_id).toBe(originalGame.winner_entry_id)
    expect(setsOf(afterGame).map(({ player1_score, player2_score }) => ({ player1_score, player2_score }))).toEqual(
      correctedSets,
    )

    const afterSporting = await sportingSnapshot(
      DEMO_NAMES.activeTournament,
      DEMO_NAMES.groupsInProgressCompetition,
    )
    expect(afterSporting.competition.status_code).toBe(originalSporting.competition.status_code)
    expect(afterSporting.standings).toEqual(originalSporting.standings)

    const originalSportingGame = originalSporting.games.find((game) => game.id === originalGame.id)
    const afterSportingGame = afterSporting.games.find((game) => game.id === originalGame.id)
    expect(afterSportingGame.winner).toBe(originalSportingGame.winner)
    expect(afterSportingGame.status).toBe('finished')
    expect(afterSportingGame.sets.map(({ player1_score, player2_score }) => ({ player1_score, player2_score }))).toEqual(
      correctedSets,
    )

    for (const game of originalSporting.games) {
      if (game.id === originalGame.id) {
        continue
      }

      expect(afterSporting.games.find((item) => item.id === game.id)).toEqual(game)
    }
  })

  await phase('auditoría de la corrección', async () => {
    await openNav(page, 'Auditoría', 'Auditoría')
    await page.getByLabel('Acción').selectOption('game.result_corrected')
    const filtered = apiResponse(page, 'GET', '/api/v1/audit-logs')
    await page.getByRole('button', { name: 'Filtrar' }).click()
    expect((await filtered).status()).toBe(200)
    const correctionRow = page.getByRole('row').filter({ hasText: 'Corrección de resultado' })
    await expect(correctionRow).toHaveCount(1)
    await expect(correctionRow).toContainText('Admin TDM')
    await expect(correctionRow).toContainText(DEMO_NAMES.groupsInProgressCompetition)

    const detail = page.waitForResponse((response) => {
      if (response.request().method() !== 'GET') {
        return false
      }

      try {
        return /^\/api\/v1\/audit-logs\/\d+$/.test(new URL(response.url()).pathname)
      } catch {
        return false
      }
    })
    await page.getByRole('button', { name: 'Ver detalle' }).first().click()
    expect((await detail).status()).toBe(200)

    const dialog = page.getByRole('dialog', { name: 'Corrección de resultado' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('heading', { name: 'Corrección de resultado' })).toBeVisible()
    await expect(dialog.getByText(CORRECTION_REASON)).toBeVisible()
    await dialog.getByRole('button', { name: 'Cerrar' }).click()
    await expect(dialog).toBeHidden()
  })

  await phase('permisos de organizador', async () => {
    await openNav(page, 'Torneos', 'Torneos')
    const created = apiResponse(page, 'POST', '/api/v1/tournaments')
    await createTournament(page, { name: TOURNAMENT, location: DEFAULT_LOCATION, date })
    expect((await created).status()).toBe(201)
    await expect(page.getByText('Torneo creado correctamente.')).toBeVisible()
    await expect(tournamentRow(page, TOURNAMENT)).toContainText('Borrador')

    const tournaments = await listTournaments()
    expect(tournaments.database).toBe('tdm_e2e')
    expect(tournaments.names).toContain(TOURNAMENT)
    expect(tournaments.names).toContain(DEMO_NAMES.activeTournament)

    const catalogSnapshot = await tournamentCatalogSnapshot()
    expect(catalogSnapshot.names).toContain(TOURNAMENT)
  })

  await finish()

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})
