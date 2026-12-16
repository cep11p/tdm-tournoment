import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { authorizationArtifacts } from '../support/authorizationArtifacts.js'
import { expect, test } from '../support/authorizationFixture.js'
import {
  apiRequest,
  collectionData,
  invalidBearerApiRequest,
  publicApiRequest,
  sessionIdentity,
} from '../support/apiSession.js'
import { DEMO_NAMES, resolveDemoCatalog } from '../support/demoCatalog.js'
import { assertCredentialsForRoles } from '../support/env.js'
import {
  assertUnchanged,
  sportingSnapshot,
  tournamentCatalogSnapshot,
} from '../support/persistence.js'
import { EXPECTED_ROLE_IDENTITY } from '../support/roleProfile.js'
import { loginAsRole } from '../support/roleAuth.js'
import { listTournaments } from '../support/reset.js'
import { createPhaseTimer } from '../support/timing.js'
import { DEFAULT_LOCATION, executionDate } from '../support/ui.js'

test.use({
  ...authorizationArtifacts,
  video: 'off',
})

const REJECTED_TOURNAMENT = 'HTTP Torneo sin sesión'
const MISSING_GAME_ID = 999999999

function setsOf(game) {
  return [...(game.sets ?? [])]
    .sort((left, right) => left.set_number - right.set_number)
    .map((set) => ({
      player1_score: set.player1_score,
      player2_score: set.player2_score,
    }))
}

async function gameState(page, gameId) {
  const response = await apiRequest(page, { path: `/games/${gameId}`, expectedStatus: 200 })
  const game = response.body?.data ?? response.body
  return {
    id: game.id,
    status: game.status,
    winner_entry_id: game.winner_entry_id,
    sets: setsOf(game),
    updated_at: game.updated_at,
  }
}

function expectUnauthenticated(result) {
  expect(result.status).toBe(401)
  expect(result.body?.message).toBe('No autenticado.')
  expect(result.body?.code).toBe('unauthenticated')
}

test('HTTP transversal: lecturas administrativas, 401, token inválido y binding', async ({ page, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const { phase, finish } = createPhaseTimer('AUTH-HTTP')
  assertCredentialsForRoles(['player'])

  const tournaments = await listTournaments()
  expect(tournaments.database).toBe('tdm_e2e')
  expect(tournaments.names).toContain(DEMO_NAMES.activeTournament)

  const date = executionDate()
  let catalog = null

  await phase('A lecturas administrativas', async () => {
    expectUnauthenticated(await publicApiRequest({ path: '/tournaments', expectedStatus: 401 }))
    expectUnauthenticated(await publicApiRequest({ path: '/rankings', expectedStatus: 401 }))
    expectUnauthenticated(await publicApiRequest({ path: '/players', expectedStatus: 401 }))
    expectUnauthenticated(await publicApiRequest({ path: '/categories', expectedStatus: 401 }))
    expectUnauthenticated(await publicApiRequest({ path: '/clubs', expectedStatus: 401 }))

    const profile = await loginAsRole(page, 'player')
    expect(profile.email).toBe(EXPECTED_ROLE_IDENTITY.player.email)
    expect(sessionIdentity(page).role).toBe('player')

    catalog = await resolveDemoCatalog(page)

    const list = await apiRequest(page, { path: '/tournaments', expectedStatus: 200 })
    expect(collectionData(list.body).some((item) => item.id === catalog.activeTournament.id)).toBe(true)
    expect(collectionData(list.body).some((item) => item.name === DEMO_NAMES.activeTournament)).toBe(true)

    const detail = await apiRequest(page, {
      path: `/tournaments/${catalog.activeTournament.id}`,
      expectedStatus: 200,
    })
    const tournament = detail.body?.data ?? detail.body
    expect(tournament.id).toBe(catalog.activeTournament.id)
    expect(tournament.name).toBe(DEMO_NAMES.activeTournament)

    const rankings = await apiRequest(page, { path: '/rankings', expectedStatus: 200 })
    expect(collectionData(rankings.body).some((item) => item.name === DEMO_NAMES.singlesRanking)).toBe(true)

    const groups = await apiRequest(page, {
      path: `/competitions/${catalog.groupsInProgressCompetition.id}/groups`,
      expectedStatus: 200,
    })
    expect(collectionData(groups.body).some((item) => item.name === DEMO_NAMES.groupA)).toBe(true)

    const standings = await apiRequest(page, {
      path: `/groups/${collectionData(groups.body).find((item) => item.name === DEMO_NAMES.groupA).id}/standings`,
      expectedStatus: 200,
    })
    expect(standings.body?.data ?? standings.body).toBeTruthy()

    const bracket = await apiRequest(page, {
      path: `/competitions/${catalog.bracketCompetition.id}/bracket`,
      expectedStatus: 200,
    })
    expect(Number((bracket.body?.data ?? bracket.body).competition_id)).toBe(Number(catalog.bracketCompetition.id))

    expectUnauthenticated(
      await publicApiRequest({
        path: `/tournaments/${catalog.activeTournament.id}`,
        expectedStatus: 401,
      }),
    )
    expectUnauthenticated(
      await publicApiRequest({
        path: `/competitions/${catalog.groupsInProgressCompetition.id}/groups`,
        expectedStatus: 401,
      }),
    )
    expectUnauthenticated(
      await publicApiRequest({
        path: `/games/${catalog.pendingGame.id}`,
        expectedStatus: 401,
      }),
    )
    const groupA = collectionData(groups.body).find((item) => item.name === DEMO_NAMES.groupA)
    expectUnauthenticated(
      await publicApiRequest({
        path: `/groups/${groupA.id}/print/pdf`,
        expectedStatus: 401,
      }),
    )
    expectUnauthenticated(
      await publicApiRequest({
        path: `/competitions/${catalog.groupsInProgressCompetition.id}/groups/print/pdf`,
        expectedStatus: 401,
      }),
    )
    expectUnauthenticated(
      await publicApiRequest({
        path: `/team-ties/${catalog.teamTie.id}/print/pdf`,
        expectedStatus: 401,
      }),
    )
  })

  await phase('B endpoints protegidos sin autenticación', async () => {
    const pendingResponse = await apiRequest(page, {
      path: `/games/${catalog.pendingGame.id}`,
      expectedStatus: 200,
    })
    const pendingGame = pendingResponse.body?.data ?? pendingResponse.body
    expect(pendingGame.status).toBe('pending')

    const correctableResponse = await apiRequest(page, {
      path: `/games/${catalog.correctableGame.id}`,
      expectedStatus: 200,
    })
    const correctableGame = correctableResponse.body?.data ?? correctableResponse.body
    expect(correctableGame.status).toBe('finished')
    expect(correctableGame.sets.length).toBeGreaterThan(0)

    const beforeCatalog = await tournamentCatalogSnapshot()
    const beforePending = await gameState(page, catalog.pendingGame.id)
    const beforeCorrectable = await gameState(page, catalog.correctableGame.id)
    const beforeSporting = await sportingSnapshot(
      DEMO_NAMES.activeTournament,
      DEMO_NAMES.groupsInProgressCompetition,
    )

    expectUnauthenticated(await publicApiRequest({ path: '/me', expectedStatus: 401 }))
    expectUnauthenticated(
      await publicApiRequest({
        method: 'POST',
        path: '/tournaments',
        data: {
          name: REJECTED_TOURNAMENT,
          location: DEFAULT_LOCATION,
          start_date: date,
        },
        expectedStatus: 401,
      }),
    )
    expectUnauthenticated(
      await publicApiRequest({
        method: 'POST',
        path: `/games/${catalog.pendingGame.id}/sets`,
        data: {
          set_number: 1,
          player1_score: 11,
          player2_score: 5,
        },
        expectedStatus: 401,
      }),
    )
    expectUnauthenticated(
      await publicApiRequest({
        method: 'POST',
        path: `/games/${catalog.correctableGame.id}/corrections`,
        data: {
          reason: 'Intento de corrección sin autenticación',
          sets: setsOf(correctableGame),
        },
        expectedStatus: 401,
      }),
    )
    expectUnauthenticated(await publicApiRequest({ path: '/audit-logs', expectedStatus: 401 }))
    expectUnauthenticated(await publicApiRequest({ path: '/rating-systems', expectedStatus: 401 }))

    assertUnchanged(beforeCatalog, await tournamentCatalogSnapshot(), 'el catálogo de torneos')
    expect((await listTournaments()).names).not.toContain(REJECTED_TOURNAMENT)
    assertUnchanged(beforePending, await gameState(page, catalog.pendingGame.id), 'el partido pendiente')
    assertUnchanged(beforeCorrectable, await gameState(page, catalog.correctableGame.id), 'el partido corregible')
    assertUnchanged(
      beforeSporting,
      await sportingSnapshot(DEMO_NAMES.activeTournament, DEMO_NAMES.groupsInProgressCompetition),
      'el estado deportivo de grupos en progreso',
    )
  })

  await phase('C token inválido', async () => {
    const invalidMe = await invalidBearerApiRequest({ path: '/me', expectedStatus: 401 })
    expectUnauthenticated(invalidMe)
    const invalidAudit = await invalidBearerApiRequest({ path: '/audit-logs', expectedStatus: 401 })
    expectUnauthenticated(invalidAudit)
    expectUnauthenticated(await invalidBearerApiRequest({ path: '/tournaments', expectedStatus: 401 }))
    expectUnauthenticated(await invalidBearerApiRequest({ path: '/rankings', expectedStatus: 401 }))
  })

  await phase('D diferencia entre 401 y 403', async () => {
    const anonymous = await publicApiRequest({ path: '/audit-logs', expectedStatus: 401 })
    expectUnauthenticated(anonymous)

    expect(sessionIdentity(page).role).toBe('player')
    await apiRequest(page, { path: '/tournaments', expectedStatus: 200 })
    await apiRequest(page, { path: '/rankings', expectedStatus: 200 })

    const forbidden = await apiRequest(page, { path: '/audit-logs', expectedStatus: 403 })
    expect(forbidden.status).toBe(403)
    expect(forbidden.body?.message).toBe('No autorizado.')
    expect(forbidden.body?.code).toBe('forbidden')
    expect(anonymous.status).not.toBe(forbidden.status)
  })

  await phase('E orden de route model binding', async () => {
    const beforePending = await gameState(page, catalog.pendingGame.id)
    const existing = await publicApiRequest({
      method: 'POST',
      path: `/games/${catalog.pendingGame.id}/sets`,
      data: {
        set_number: 1,
        player1_score: 11,
        player2_score: 5,
      },
      expectedStatus: 401,
    })
    expectUnauthenticated(existing)

    const existingRead = await publicApiRequest({
      path: `/games/${catalog.pendingGame.id}`,
      expectedStatus: 401,
    })
    expectUnauthenticated(existingRead)

    const missingRead = await publicApiRequest({ path: `/games/${MISSING_GAME_ID}` })
    expect([401, 404]).toContain(missingRead.status)
    expect(missingRead.status).not.toBe(200)

    const missing = await publicApiRequest({
      method: 'POST',
      path: `/games/${MISSING_GAME_ID}/sets`,
      data: {
        set_number: 1,
        player1_score: 11,
        player2_score: 5,
      },
    })

    expect([401, 404]).toContain(missing.status)
    expect(missing.status).not.toBe(200)
    expect(missing.status).not.toBe(403)

    const finding =
      existing.status === 401 && (missing.status === 404 || missingRead.status === 404)
        ? 'posible exposición de existencia de recursos por el orden del middleware: recurso existente 401, recurso inexistente 404'
        : `comportamiento observado: existente ${existing.status}, lectura inexistente ${missingRead.status}, escritura inexistente ${missing.status}`

    await test.info().attach('route-model-binding.txt', {
      body: [
        `POST /games/${catalog.pendingGame.id}/sets sin autenticación: ${existing.status}`,
        `GET /games/${catalog.pendingGame.id} sin autenticación: ${existingRead.status}`,
        `GET /games/${MISSING_GAME_ID} sin autenticación: ${missingRead.status}`,
        `POST /games/${MISSING_GAME_ID}/sets sin autenticación: ${missing.status}`,
        finding,
        `cuerpo lectura inexistente: ${JSON.stringify(missingRead.body)}`,
        `cuerpo escritura inexistente: ${JSON.stringify(missing.body)}`,
      ].join('\n'),
      contentType: 'text/plain',
    })

    assertUnchanged(beforePending, await gameState(page, catalog.pendingGame.id), 'el partido pendiente tras el binding')
  })

  await finish()

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})
