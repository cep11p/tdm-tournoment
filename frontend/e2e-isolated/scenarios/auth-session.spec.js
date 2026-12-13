import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { authorizationArtifacts } from '../support/authorizationArtifacts.js'
import { expect, test } from '../support/authorizationFixture.js'
import {
  apiRequest,
  hasApiSession,
  publicApiRequest,
  sessionIdentity,
} from '../support/apiSession.js'
import { DEMO_NAMES, resolveDemoCatalog } from '../support/demoCatalog.js'
import { assertCredentialsForRoles } from '../support/env.js'
import {
  openCompetitionByName,
  openTournamentByName,
  tournamentRow,
} from '../support/navigation.js'
import { assertRoleProfile, EXPECTED_ROLE_IDENTITY, EXPECTED_ROLE_PERMISSIONS } from '../support/roleProfile.js'
import { loginAsRole, logoutRole } from '../support/roleAuth.js'
import { listTournaments } from '../support/reset.js'
import { createPhaseTimer } from '../support/timing.js'
import { openSection } from '../support/ui.js'

test.use({
  ...authorizationArtifacts,
  video: 'off',
})

const ADMIN_PERMISSIONS = ['audit.view', 'ratings.manage', 'tournaments.manage', 'matches.correct_result']

function nav(page) {
  return page.getByRole('complementary').getByRole('navigation').getByRole('link')
}

function playerName(player) {
  return `${player?.first_name ?? ''} ${player?.last_name ?? ''}`.trim()
}

function matchupOf(game) {
  return `${playerName(game.player1)} vs ${playerName(game.player2)}`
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

async function expectForbidden(page, path) {
  await page.goto(path)
  await expect(page).toHaveURL(/\/forbidden/)
  await expect(page.getByRole('heading', { name: 'Acceso denegado', exact: true })).toBeVisible()
  await expect(page.getByText('No tenés permiso para acceder a esta sección.')).toBeVisible()
}

async function settle(page) {
  await page.waitForLoadState('networkidle')
}

function waitGet(page, pathname) {
  return page.waitForResponse((response) => {
    if (response.request().method() !== 'GET') {
      return false
    }

    try {
      return new URL(response.url()).pathname === pathname
    } catch {
      return false
    }
  })
}

async function openAudit(page) {
  const logs = waitGet(page, '/api/v1/audit-logs')
  const tournaments = waitGet(page, '/api/v1/tournaments')
  await openNav(page, 'Auditoría', 'Auditoría')
  expect((await logs).status()).toBe(200)
  expect((await tournaments).status()).toBe(200)
}

async function reloadAudit(page) {
  const logs = waitGet(page, '/api/v1/audit-logs')
  const tournaments = waitGet(page, '/api/v1/tournaments')
  await page.reload()
  expect((await logs).status()).toBe(200)
  expect((await tournaments).status()).toBe(200)
}

async function expectIdentity(page, role) {
  await expect(page.getByText(EXPECTED_ROLE_IDENTITY[role].name, { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible()
}

async function expectProfile(page, role) {
  const response = await apiRequest(page, { path: '/me', expectedStatus: 200 })
  const profile = response.body?.data
  assertRoleProfile(profile, role)
  expect(profile.email).toBe(EXPECTED_ROLE_IDENTITY[role].email)
  expect([...profile.permissions].sort()).toEqual([...EXPECTED_ROLE_PERMISSIONS[role]].sort())
  return profile
}

async function expectBoundSession(page, role) {
  expect(hasApiSession(page)).toBe(true)
  expect(sessionIdentity(page)).toMatchObject({
    role,
    email: EXPECTED_ROLE_IDENTITY[role].email,
  })
  const profile = await expectProfile(page, role)
  expect(profile.email).toBe(sessionIdentity(page).email)
  return profile
}

async function openPendingGroupGame(page, game) {
  await openNav(page, 'Torneos', 'Torneos')
  await openTournamentByName(page, DEMO_NAMES.activeTournament)
  await openCompetitionByName(page, DEMO_NAMES.groupsInProgressCompetition)
  await openSection(page, /Fase de grupos/)
  await page.getByRole('row').filter({ hasText: DEMO_NAMES.groupA }).getByRole('link', { name: 'Ver partidos' }).click()
  await expect(page.getByRole('heading', { name: new RegExp(DEMO_NAMES.groupA) })).toBeVisible()
  return revealGroupGame(page, game)
}

test('sesión transversal: recarga, cierre y cambio de usuario', async ({ page, context, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const { phase, finish } = createPhaseTimer('AUTH-SESSION')
  assertCredentialsForRoles(['admin', 'player', 'scorekeeper', 'organizer'])

  const tournaments = await listTournaments()
  expect(tournaments.database).toBe('tdm_e2e')
  expect(tournaments.names).toContain(DEMO_NAMES.activeTournament)

  let adminSubject = null
  let demo = null
  let pendingGame = null
  let correctableGame = null

  await phase('A sesión inicial como administrador', async () => {
    const profile = await loginAsRole(page, 'admin')
    expect(profile.email).toBe(EXPECTED_ROLE_IDENTITY.admin.email)
    expect([...profile.permissions].sort()).toEqual([...EXPECTED_ROLE_PERMISSIONS.admin].sort())
    expect(profile.capabilities?.table_allocation_enabled).toBe(false)
    await expectIdentity(page, 'admin')
    await expect(page.getByRole('link', { name: 'Mesas en juego', exact: true })).toHaveCount(0)

    await expect(nav(page).filter({ hasText: 'Auditoría' })).toBeVisible()
    await expect(nav(page).filter({ hasText: 'Sistemas de rating' })).toBeVisible()
    await openAudit(page)
    await expect(page).toHaveURL(/\/audit-logs$/)
    await expect(page.getByRole('button', { name: 'Filtrar' })).toBeVisible()
    const ratingSystems = waitGet(page, '/api/v1/rating-systems')
    await openNav(page, 'Sistemas de rating', 'Sistemas de rating')
    expect((await ratingSystems).status()).toBe(200)
    await expect(page).toHaveURL(/\/rating-systems$/)

    await expectBoundSession(page, 'admin')
    adminSubject = sessionIdentity(page).subject
    expect(adminSubject).toBeTruthy()
    await apiRequest(page, { path: '/audit-logs', expectedStatus: 200 })
    await apiRequest(page, { path: '/rating-systems', expectedStatus: 200 })
    expect(context.pages()).toHaveLength(1)
  })

  await phase('B recarga de ruta protegida', async () => {
    await openAudit(page)
    await expect(page).toHaveURL(/\/audit-logs$/)
    await expect(page.getByRole('button', { name: 'Filtrar' })).toBeVisible()
    const before = new URL(page.url())

    await reloadAudit(page)
    await expect(page.getByRole('heading', { name: 'Auditoría', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Filtrar' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible()
    await expect(page.locator('#username')).toHaveCount(0)
    await expectIdentity(page, 'admin')
    await expect(page).toHaveURL(/\/audit-logs$/)
    expect(new URL(page.url()).pathname).toBe(before.pathname)
    expect(new URL(page.url()).origin).toBe(before.origin)
    await expect(page).not.toHaveURL(/\/forbidden/)
    await expect(nav(page).filter({ hasText: 'Auditoría' })).toBeVisible()
    await expect(nav(page).filter({ hasText: 'Sistemas de rating' })).toBeVisible()
    await expectBoundSession(page, 'admin')
    expect(sessionIdentity(page).subject).toBe(adminSubject)
    await apiRequest(page, { path: '/audit-logs', expectedStatus: 200 })
    await expect(page.getByRole('button', { name: 'Filtrar' })).toBeVisible()
  })

  await phase('C cierre de sesión', async () => {
    await settle(page)
    await logoutRole(page)
    await expect(page.locator('#username')).toBeVisible()
    await expect(page.locator('#password')).toBeVisible()
    expect(page.url()).toContain('/realms/tdm-e2e/')
    await expect(page.getByRole('heading', { name: 'Auditoría', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toHaveCount(0)

    expect(hasApiSession(page)).toBe(false)
    expect(sessionIdentity(page)).toBeNull()
    await expect(apiRequest(page, { path: '/me', expectedStatus: 200 })).rejects.toThrow(/sesión API/)
    await expect(apiRequest(page, { path: '/audit-logs', expectedStatus: 200 })).rejects.toThrow(/sesión API/)

    await settle(page)
    await page.goto('/audit-logs')
    await expect(page.locator('#username')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('heading', { name: 'Auditoría', exact: true })).toHaveCount(0)
    await expect(page.getByText('Admin TDM')).toHaveCount(0)
    await page.goto('/rating-systems')
    await expect(page.locator('#username')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('heading', { name: 'Sistemas de rating', exact: true })).toHaveCount(0)
  })

  await phase('D cambio de administrador a jugador', async () => {
    const profile = await loginAsRole(page, 'player')
    expect(profile.email).toBe(EXPECTED_ROLE_IDENTITY.player.email)
    expect([...profile.permissions].sort()).toEqual([...EXPECTED_ROLE_PERMISSIONS.player].sort())
    expect(profile.permissions.every((permission) => permission.endsWith('.view'))).toBe(true)
    for (const permission of ADMIN_PERMISSIONS) {
      expect(profile.permissions).not.toContain(permission)
    }
    expect(profile.permissions).not.toContain('matches.record_result')
    await expectIdentity(page, 'player')
    await expect(page.getByText('Admin TDM')).toHaveCount(0)

    await expectBoundSession(page, 'player')
    expect(sessionIdentity(page).subject).not.toBe(adminSubject)
    expect(sessionIdentity(page).role).toBe('player')

    await expect(nav(page).filter({ hasText: 'Auditoría' })).toHaveCount(0)
    await expect(nav(page).filter({ hasText: 'Sistemas de rating' })).toHaveCount(0)

    const listed = waitGet(page, '/api/v1/tournaments')
    await openNav(page, 'Torneos', 'Torneos')
    expect((await listed).status()).toBe(200)
    await expect(page.getByRole('button', { name: 'Nuevo torneo' })).toHaveCount(0)
    await expect(tournamentRow(page, DEMO_NAMES.activeTournament)).toHaveCount(1)
    await openTournamentByName(page, DEMO_NAMES.activeTournament)
    await expect(page.getByRole('heading', { name: DEMO_NAMES.activeTournament, exact: true })).toBeVisible()

    demo = await resolveDemoCatalog()
    const pendingResponse = await publicApiRequest({
      path: `/games/${demo.pendingGame.id}`,
      expectedStatus: 200,
    })
    pendingGame = pendingResponse.body?.data ?? pendingResponse.body
    const pendingCard = await openPendingGroupGame(page, pendingGame)
    await expect(pendingCard.getByRole('button', { name: 'Cargar resultado' })).toHaveCount(0)

    const finishedResponse = await publicApiRequest({
      path: `/games/${demo.correctableGame.id}`,
      expectedStatus: 200,
    })
    correctableGame = finishedResponse.body?.data ?? finishedResponse.body
    await page.goto(`/games/${correctableGame.id}`)
    await expect(page.getByRole('heading', { name: matchupOf(correctableGame), exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Corregir resultado' })).toHaveCount(0)

    await settle(page)
    await expectForbidden(page, '/audit-logs')
    await expectForbidden(page, '/rating-systems')
    const denied = await apiRequest(page, { path: '/audit-logs', expectedStatus: 403 })
    expect(denied.body?.code).toBe('forbidden')
    expect(denied.status).not.toBe(200)

    const listedAgain = waitGet(page, '/api/v1/tournaments')
    await page.goto('/tournaments')
    expect((await listedAgain).status()).toBe(200)
    await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()
    await expect(tournamentRow(page, DEMO_NAMES.activeTournament)).toBeVisible()
    const listedReload = waitGet(page, '/api/v1/tournaments')
    await page.reload()
    expect((await listedReload).status()).toBe(200)
    await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()
    await expect(tournamentRow(page, DEMO_NAMES.activeTournament)).toBeVisible()
    await expectIdentity(page, 'player')
    await expect(page.getByText('Admin TDM')).toHaveCount(0)
    await expect(nav(page).filter({ hasText: 'Auditoría' })).toHaveCount(0)
    await expect(nav(page).filter({ hasText: 'Sistemas de rating' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Nuevo torneo' })).toHaveCount(0)
    await expectBoundSession(page, 'player')
    expect(sessionIdentity(page).subject).not.toBe(adminSubject)
    await apiRequest(page, { path: '/audit-logs', expectedStatus: 403 })
    await settle(page)
    await expectForbidden(page, '/audit-logs')
  })

  await phase('E cambio de jugador a scorekeeper', async () => {
    await settle(page)
    await logoutRole(page)
    await expect(page.locator('#username')).toBeVisible()

    const profile = await loginAsRole(page, 'scorekeeper')
    expect(profile.email).toBe(EXPECTED_ROLE_IDENTITY.scorekeeper.email)
    expect([...profile.permissions].sort()).toEqual([...EXPECTED_ROLE_PERMISSIONS.scorekeeper].sort())
    expect(profile.permissions).toContain('matches.record_result')
    expect(profile.permissions).not.toContain('matches.correct_result')
    expect(profile.permissions).not.toContain('tournaments.manage')
    await expectIdentity(page, 'scorekeeper')
    await expect(page.getByText('Player TDM')).toHaveCount(0)
    await expect(page.getByText('Admin TDM')).toHaveCount(0)
    await expectBoundSession(page, 'scorekeeper')
    expect(sessionIdentity(page).role).toBe('scorekeeper')

    await expect(nav(page).filter({ hasText: 'Auditoría' })).toHaveCount(0)
    await expect(nav(page).filter({ hasText: 'Sistemas de rating' })).toHaveCount(0)
    const scorekeeperTournaments = waitGet(page, '/api/v1/tournaments')
    await openNav(page, 'Torneos', 'Torneos')
    expect((await scorekeeperTournaments).status()).toBe(200)
    await expect(page.getByRole('button', { name: 'Nuevo torneo' })).toHaveCount(0)

    demo = demo ?? (await resolveDemoCatalog())
    const pendingResponse = await publicApiRequest({
      path: `/games/${demo.pendingGame.id}`,
      expectedStatus: 200,
    })
    pendingGame = pendingResponse.body?.data ?? pendingResponse.body
    expect(pendingGame.status).toBe('pending')
    const pendingCard = await openPendingGroupGame(page, pendingGame)
    await expect(pendingCard.getByRole('button', { name: 'Cargar resultado' })).toBeVisible()

    const finishedResponse = await publicApiRequest({
      path: `/games/${demo.correctableGame.id}`,
      expectedStatus: 200,
    })
    correctableGame = finishedResponse.body?.data ?? finishedResponse.body
    await page.goto(`/games/${correctableGame.id}`)
    await expect(page.getByRole('heading', { name: matchupOf(correctableGame), exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Corregir resultado' })).toHaveCount(0)
    await settle(page)
  })

  await phase('F cambio de scorekeeper a organizador', async () => {
    await settle(page)
    await logoutRole(page)
    await expect(page.locator('#username')).toBeVisible()

    const profile = await loginAsRole(page, 'organizer')
    expect(profile.email).toBe(EXPECTED_ROLE_IDENTITY.organizer.email)
    expect([...profile.permissions].sort()).toEqual([...EXPECTED_ROLE_PERMISSIONS.organizer].sort())
    expect(profile.permissions).toContain('tournaments.manage')
    expect(profile.permissions).toContain('competitions.manage')
    expect(profile.permissions).not.toContain('audit.view')
    expect(profile.permissions).not.toContain('ratings.manage')
    expect(profile.permissions).not.toContain('matches.correct_result')
    await expectIdentity(page, 'organizer')
    await expect(page.getByText('Scorekeeper TDM')).toHaveCount(0)
    await expect(page.getByText('Admin TDM')).toHaveCount(0)
    await expectBoundSession(page, 'organizer')

    await expect(nav(page).filter({ hasText: 'Auditoría' })).toHaveCount(0)
    await expect(nav(page).filter({ hasText: 'Sistemas de rating' })).toHaveCount(0)
    const organizerTournaments = waitGet(page, '/api/v1/tournaments')
    await openNav(page, 'Torneos', 'Torneos')
    expect((await organizerTournaments).status()).toBe(200)
    await expect(page.getByRole('button', { name: 'Nuevo torneo' })).toBeVisible()
    await openTournamentByName(page, DEMO_NAMES.activeTournament)
    await expect(page.getByRole('button', { name: 'Nueva competencia' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Editar torneo' })).toBeVisible()

    demo = demo ?? (await resolveDemoCatalog())
    const finishedResponse = await publicApiRequest({
      path: `/games/${demo.correctableGame.id}`,
      expectedStatus: 200,
    })
    correctableGame = finishedResponse.body?.data ?? finishedResponse.body
    await page.goto(`/games/${correctableGame.id}`)
    await expect(page.getByRole('heading', { name: matchupOf(correctableGame), exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Corregir resultado' })).toHaveCount(0)
    await settle(page)

    await logoutRole(page)
    await expect(page.locator('#username')).toBeVisible()
    expect(hasApiSession(page)).toBe(false)
    expect(page.url()).toContain('/realms/tdm-e2e/')
  })

  await finish()

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})
