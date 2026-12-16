import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { authorizationArtifacts } from '../support/authorizationArtifacts.js'
import { expect, test } from '../support/authorizationFixture.js'
import { apiRequest, collectionData } from '../support/apiSession.js'
import { DEMO_NAMES, resolveDemoCatalog, uniqueMatch } from '../support/demoCatalog.js'
import { PLAYERS } from '../support/directKnockout.js'
import {
  assertUnchanged,
  playingTablesSnapshot,
  rankingsSnapshot,
  sportingSnapshot,
  structureSnapshot,
  teamSnapshot,
  tournamentCatalogSnapshot,
} from '../support/persistence.js'
import { loginAsRole, logoutRole } from '../support/roleAuth.js'
import { listTournaments } from '../support/reset.js'
import {
  competitionRow,
  openCompetitionByName,
  openTournamentByName,
  tournamentRow,
} from '../support/navigation.js'
import { createPhaseTimer } from '../support/timing.js'
import {
  confirmSinglesRegistration,
  createTournament,
  fillCompetitionBasics,
  fillCompetitionRules,
  findSinglesPlayerRow,
  markAllPresent,
  openCreateCompetitionDialog,
  openSinglesRegistration,
  saveCompetition,
} from '../support/tournamentFlow.js'
import { DEFAULT_LOCATION, executionDate, openSection } from '../support/ui.js'

const PREP_TOURNAMENT = 'R4 Preparación'
const PREP_BRACKET = 'R4 Directa'

test.use({
  ...authorizationArtifacts,
  video: 'off',
})

const REJECTED_TOURNAMENT = 'R4 Torneo prohibido'
const REJECTED_RANKING = 'R4 Ranking prohibido'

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

async function expectForbidden(page, path) {
  await page.goto(path)
  await expect(page).toHaveURL(/\/forbidden/)
  await expect(page.getByRole('heading', { name: 'Acceso denegado', exact: true })).toBeVisible()
  await expect(page.getByText('No tenés permiso para acceder a esta sección.')).toBeVisible()
}

async function groupStandings(page, groupId) {
  const response = await apiRequest(page, {
    path: `/groups/${groupId}/standings`,
    expectedStatus: 200,
  })
  return response.body?.data ?? response.body
}

async function gameState(page, gameId) {
  const response = await apiRequest(page, { path: `/games/${gameId}`, expectedStatus: 200 })
  const game = response.body?.data ?? response.body
  return {
    id: game.id,
    status: game.status,
    winner_entry_id: game.winner_entry_id,
    sets_won: game.sets_won,
    sets: setsOf(game),
    updated_at: game.updated_at,
  }
}

async function rejectUnchanged(page, request, readState, label) {
  const before = await readState()
  await apiRequest(page, { ...request, expectedStatus: 403 })
  assertUnchanged(before, await readState(), label)
}

async function lineupTarget(page, teamTieId) {
  const response = await apiRequest(page, { path: `/team-ties/${teamTieId}`, expectedStatus: 200 })
  const tie = response.body?.data ?? response.body
  const rubbers = [...(tie.team_tie_games ?? [])].sort((left, right) => left.slot_order - right.slot_order)
  const rubber = rubbers.find((item) => item.game?.status === 'pending')

  if (!rubber) {
    throw new Error('El enfrentamiento final no tiene un partido interno pendiente para definir integrantes.')
  }

  const needed = rubber.modality === 'doubles' ? 2 : 1
  const fromLineup = (side) => (rubber.lineup?.[side] ?? []).map((player) => player.player_id).filter(Boolean)
  const fromEntry = (side) => (tie[side]?.members ?? []).map((member) => member.id).filter(Boolean)
  const entry1 = fromLineup('entry1').length >= needed ? fromLineup('entry1').slice(0, needed) : fromEntry('entry1').slice(0, needed)
  const entry2 = fromLineup('entry2').length >= needed ? fromLineup('entry2').slice(0, needed) : fromEntry('entry2').slice(0, needed)

  if (entry1.length !== needed || entry2.length !== needed) {
    throw new Error('No hay integrantes válidos para el payload de alineación.')
  }

  return {
    id: rubber.id,
    payload: { entry1_player_ids: entry1, entry2_player_ids: entry2 },
    status: rubber.game?.status,
  }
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

async function prepareBracketTarget(page, date) {
  await loginAsRole(page, 'organizer')
  await nav(page).filter({ hasText: 'Torneos' }).click()
  await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()
  await createTournament(page, { name: PREP_TOURNAMENT, location: DEFAULT_LOCATION, date })
  const tournament = await tournamentByName(page, PREP_TOURNAMENT)
  await openTournamentByName(page, PREP_TOURNAMENT)

  const dialog = await openCreateCompetitionDialog(page)
  await fillCompetitionBasics(dialog, { name: PREP_BRACKET, category: 'Libre', type: 'singles' })
  await dialog.locator('#competition-format').selectOption('knockout_direct')
  await fillCompetitionRules(dialog, {
    format: 'knockout_direct',
    pointsPerSet: '11',
    thirdPlace: 'playoff',
    bestOf: { knockoutStage: '3', semifinal: '3', final: '3' },
  })
  await saveCompetition(dialog)
  const competition = await competitionByName(page, tournament.id, PREP_BRACKET)
  await openCompetitionByName(page, PREP_BRACKET)

  const registration = await openSinglesRegistration(page, PREP_BRACKET)
  for (const player of PLAYERS) {
    const row = await findSinglesPlayerRow(registration, player)
    await row.getByRole('checkbox').check()
  }
  await expect(registration.getByText(`${PLAYERS.length} seleccionados`)).toBeVisible()
  await confirmSinglesRegistration(registration)
  await page.getByRole('navigation', { name: 'breadcrumb' }).getByRole('link', { name: PREP_BRACKET, exact: true }).click()
  await expect(page.getByRole('heading', { name: PREP_BRACKET, exact: true })).toBeVisible()
  await openSection(page, /Check-in/)
  await markAllPresent(page)
  await expect(page.getByText('Presente', { exact: true })).toHaveCount(PLAYERS.length)
  await expect(page.getByText('Lista para generar llave', { exact: true })).toBeVisible()
  await logoutRole(page)

  return competition
}

async function groupAId(page, competitionId) {
  const response = await apiRequest(page, {
    path: `/competitions/${competitionId}/groups`,
    expectedStatus: 200,
  })
  return uniqueMatch(collectionData(response.body), (group) => group.name === DEMO_NAMES.groupA, 'el Grupo A').id
}

test('R4: autorización del jugador', async ({ page, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const { phase, finish } = createPhaseTimer('R4')
  const date = executionDate()
  let demo = null
  let pendingGame = null
  let preparedBracket = null

  await phase('sesión', async () => {
    const tournamentsBefore = await listTournaments()
    expect(tournamentsBefore.database).toBe('tdm_e2e')
    expect(tournamentsBefore.names).not.toContain('R1 Admin')
    expect(tournamentsBefore.names).not.toContain('R2 Organizador')
    expect(tournamentsBefore.names).not.toContain('R3 Preparación')
    expect(tournamentsBefore.names).not.toContain(PREP_TOURNAMENT)

    // El catálogo demo no deja una competencia lista para generar llave.
    // El organizador prepara ese estado antes del login del jugador.
    preparedBracket = await prepareBracketTarget(page, date)

    const profile = await loginAsRole(page, 'player')
    expect(profile?.capabilities?.table_allocation_enabled).toBe(false)
    expect(profile.permissions.every((permission) => permission.endsWith('.view'))).toBe(true)
    expect(profile.permissions).not.toContain('matches.record_result')
    expect(profile.permissions).not.toContain('matches.correct_result')
    await expect(page.getByRole('link', { name: 'Mesas en juego', exact: true })).toHaveCount(0)
    await expect(page.getByText('Player TDM')).toBeVisible()

    const tournaments = await listTournaments()
    expect(tournaments.database).toBe('tdm_e2e')
    expect(tournaments.names).toContain(DEMO_NAMES.activeTournament)
    expect(tournaments.names).toContain(DEMO_NAMES.finishedTournament)

    const rankings = await rankingsSnapshot(page)
    expect(rankings.some((item) => item.name === 'R1 Ranking')).toBe(false)
    expect(rankings.some((item) => item.name === DEMO_NAMES.singlesRanking)).toBe(true)

    demo = await resolveDemoCatalog(page)
    const pendingResponse = await apiRequest(page, {
      path: `/games/${demo.pendingGame.id}`,
      expectedStatus: 200,
    })
    pendingGame = pendingResponse.body?.data ?? pendingResponse.body
    expect(pendingGame.status).toBe('pending')
    expect(pendingGame.sets ?? []).toHaveLength(0)
    expect(pendingGame.winner_entry_id).toBeNull()
  })

  await phase('consultas', async () => {
    demo = demo ?? (await resolveDemoCatalog(page))

    await openNav(page, 'Torneos', 'Torneos')
    await expect(tournamentRow(page, DEMO_NAMES.activeTournament)).toHaveCount(1)
    await expect(tournamentRow(page, DEMO_NAMES.finishedTournament)).toHaveCount(1)
    await expect(tournamentRow(page, DEMO_NAMES.activeTournament)).toContainText(/En curso|En progreso|En juego/)
    await openTournamentByName(page, DEMO_NAMES.activeTournament)
    await expect(competitionRow(page, DEMO_NAMES.registrationCompetition)).toHaveCount(1)
    await expect(competitionRow(page, DEMO_NAMES.groupsInProgressCompetition)).toHaveCount(1)
    await expect(competitionRow(page, DEMO_NAMES.bracketCompetition)).toHaveCount(1)

    await openCompetitionByName(page, DEMO_NAMES.groupsInProgressCompetition)
    await openSection(page, /Fase de grupos/)
    await expect(page.getByRole('row').filter({ hasText: DEMO_NAMES.groupA })).toHaveCount(1)
    await page.getByRole('row').filter({ hasText: DEMO_NAMES.groupA }).getByRole('button', { name: 'Ver posiciones' }).click()
    const standingsDialog = page.getByRole('dialog')
    await expect(standingsDialog).toBeVisible()
    await expect(standingsDialog.getByText('Carlos Perez')).toBeVisible()
    await standingsDialog.getByRole('link', { name: 'Ver posiciones completas' }).click()
    await expect(page.getByRole('heading', { name: new RegExp(DEMO_NAMES.groupA) })).toBeVisible()
    await expect(page.getByRole('cell', { name: /Carlos Perez/ })).toBeVisible()

    await page.goto(`/groups/${await groupAId(page, demo.groupsInProgressCompetition.id)}?competitionId=${demo.groupsInProgressCompetition.id}&groupName=${encodeURIComponent(DEMO_NAMES.groupA)}`)
    await expect(page.getByRole('heading', { name: new RegExp(DEMO_NAMES.groupA) })).toBeVisible()
    const finishedResponse = await apiRequest(page, {
      path: `/games/${demo.correctableGame.id}`,
      expectedStatus: 200,
    })
    const finishedGame = finishedResponse.body?.data ?? finishedResponse.body
    const finishedCard = await revealGroupGame(page, finishedGame)
    await expect(finishedCard.getByText('Finalizado', { exact: true })).toBeVisible()
    await finishedCard.getByRole('link', { name: 'Ver detalle' }).click()
    await expect(page.getByRole('heading', { name: matchupOf(finishedGame), exact: true })).toBeVisible()
    await expect(page.getByText(/Ganador:/)).toBeVisible()
    await expect(page.getByText('Sets registrados')).toBeVisible()

    await openNav(page, 'Torneos', 'Torneos')
    await openTournamentByName(page, DEMO_NAMES.activeTournament)
    await openCompetitionByName(page, DEMO_NAMES.bracketCompetition)
    await openSection(page, /Llave eliminatoria/)
    await page.getByRole('link', { name: /Ver llave|Llave eliminatoria/ }).first().click()
    await expect(page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${DEMO_NAMES.bracketCompetition}`) })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Semifinal', exact: true }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Cargar resultado' })).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: 'Cargar resultado' })).toHaveCount(0)

    await openNav(page, 'Rankings', 'Rankings')
    await expect(page.getByText(DEMO_NAMES.singlesRanking, { exact: true })).toBeVisible()
    await expect(page.getByText(DEMO_NAMES.doublesRanking, { exact: true })).toBeVisible()

    const groupId = await groupAId(page, demo.groupsInProgressCompetition.id)
    await page.goto(`/groups/${groupId}/print?competitionId=${demo.groupsInProgressCompetition.id}&groupName=${encodeURIComponent(DEMO_NAMES.groupA)}`)
    await expect(page.getByText(new RegExp(DEMO_NAMES.groupA)).first()).toBeVisible()
    await expect(page.getByText('Carlos Perez').first()).toBeVisible()

    await page.goto('/tournaments')
    await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()
    await openTournamentByName(page, DEMO_NAMES.finishedTournament)
    await expect(page.getByRole('heading', { name: DEMO_NAMES.finishedTournament, exact: true })).toBeVisible()
    await expect(competitionRow(page, 'Singles — Finalizada')).toHaveCount(1)
    await expect(competitionRow(page, 'Singles — Finalizada')).toBeVisible()
  })

  await phase('restricciones de UI', async () => {
    demo = demo ?? (await resolveDemoCatalog(page))

    await expect(nav(page).filter({ hasText: 'Auditoría' })).toHaveCount(0)
    await expect(nav(page).filter({ hasText: 'Sistemas de rating' })).toHaveCount(0)

    await openNav(page, 'Torneos', 'Torneos')
    await expect(page.getByRole('button', { name: 'Nuevo torneo' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Editar torneo' })).toHaveCount(0)

    await openTournamentByName(page, DEMO_NAMES.activeTournament)
    await expect(page.getByRole('button', { name: 'Editar torneo' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Nueva competencia' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Editar competencia' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Agregar mesa' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Editar mesa' })).toHaveCount(0)

    await openCompetitionByName(page, DEMO_NAMES.registrationCompetition)
    await expect(page.getByRole('button', { name: 'Editar competencia' })).toHaveCount(0)
    await page.getByRole('button', { name: /Participantes/ }).click()
    const participants = page.getByRole('dialog', { name: 'Jugadores inscriptos' })
    await expect(participants).toBeVisible()
    await expect(participants.getByRole('link', { name: 'Gestionar inscripciones' })).toHaveCount(0)
    await page.goto(`/competitions/${demo.registrationCompetition.id}/registrations`)
    await expect(page.getByRole('heading', { name: new RegExp(DEMO_NAMES.registrationCompetition) })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Inscripción', exact: true })).toHaveCount(0)

    await openNav(page, 'Torneos', 'Torneos')
    await openTournamentByName(page, DEMO_NAMES.activeTournament)
    await openCompetitionByName(page, DEMO_NAMES.registrationCompetition)
    await openSection(page, /Check-in/)
    await expect(page.getByRole('button', { name: 'Marcar todos presentes' })).toHaveCount(0)
    await openSection(page, /Fase de grupos/)
    await expect(page.getByRole('button', { name: 'Generar grupos', exact: true })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Generar llave', exact: true })).toHaveCount(0)

    const pendingResponse = await apiRequest(page, {
      path: `/games/${demo.pendingGame.id}`,
      expectedStatus: 200,
    })
    pendingGame = pendingResponse.body?.data ?? pendingResponse.body
    expect(pendingGame.status).toBe('pending')

    await openNav(page, 'Torneos', 'Torneos')
    await openTournamentByName(page, DEMO_NAMES.activeTournament)
    await openCompetitionByName(page, DEMO_NAMES.groupsInProgressCompetition)
    await openSection(page, /Fase de grupos/)
    await page.getByRole('row').filter({ hasText: DEMO_NAMES.groupA }).getByRole('link', { name: 'Ver partidos' }).click()
    await expect(page.getByRole('heading', { name: new RegExp(DEMO_NAMES.groupA) })).toBeVisible()

    const pendingCard = await revealGroupGame(page, pendingGame)
    await expect(pendingCard.getByRole('button', { name: 'Cargar resultado' })).toHaveCount(0)
    await page.goto(`/games/${pendingGame.id}`)
    await expect(page.getByRole('heading', { name: matchupOf(pendingGame), exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Guardar set' })).toHaveCount(0)
    await expect(page.getByText('Registrar set')).toHaveCount(0)

    const finishedResponse = await apiRequest(page, {
      path: `/games/${demo.correctableGame.id}`,
      expectedStatus: 200,
    })
    const finishedGame = finishedResponse.body?.data ?? finishedResponse.body
    await page.goto(`/games/${finishedGame.id}`)
    await expect(page.getByRole('heading', { name: matchupOf(finishedGame), exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Corregir resultado' })).toHaveCount(0)

    await page.goto(`/team-ties/${demo.teamTie.id}`)
    await expect(page.getByRole('button', { name: 'Definir integrantes' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Editar integrantes' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Cargar resultado' })).toHaveCount(0)

    await openNav(page, 'Jugadores', 'Jugadores')
    await expect(page.getByRole('link', { name: 'Nuevo jugador' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Editar' })).toHaveCount(0)

    await openNav(page, 'Rankings', 'Rankings')
    await expect(page.getByRole('button', { name: 'Nuevo ranking' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Editar ranking' })).toHaveCount(0)
    const rankingRow = page.getByRole('row').filter({
      has: page.getByText(DEMO_NAMES.singlesRanking, { exact: true }),
    })
    await rankingRow.getByRole('link', { name: 'Ver ranking' }).click()
    await expect(page.getByRole('heading', { name: DEMO_NAMES.singlesRanking, exact: true })).toBeVisible()
    await expect(page.getByText('Cargando ranking...')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Administrar reglas' })).toHaveCount(0)

    await expectForbidden(page, '/players/create')
    await expectForbidden(page, '/tournaments/create')
    await expectForbidden(page, '/audit-logs')
    await expectForbidden(page, '/rating-systems')
    await expectForbidden(page, `/rankings/${demo.rankings.singles.id}/rules`)
  })

  await phase('autorización del backend', async () => {
    demo = demo ?? (await resolveDemoCatalog(page))
    const players = await apiRequest(page, {
      path: '/players?include_inactive=1&sort=id',
      expectedStatus: 200,
    })
    const unregistered = uniqueMatch(
      collectionData(players.body),
      (player) => player.first_name === 'Pablo' && player.last_name === 'Romero',
      'el jugador Pablo Romero',
    )

    const pendingResponse = await apiRequest(page, {
      path: `/games/${demo.pendingGame.id}`,
      expectedStatus: 200,
    })
    pendingGame = pendingResponse.body?.data ?? pendingResponse.body
    expect(pendingGame.status).toBe('pending')
    expect(pendingGame.sets ?? []).toHaveLength(0)

    const correctableResponse = await apiRequest(page, {
      path: `/games/${demo.correctableGame.id}`,
      expectedStatus: 200,
    })
    const correctableGame = correctableResponse.body?.data ?? correctableResponse.body
    expect(correctableGame.status).toBe('finished')
    expect(correctableGame.sets.length).toBeGreaterThan(0)

    const lineup = await lineupTarget(page, demo.teamTie.id)
    expect(lineup.status).toBe('pending')

    await rejectUnchanged(
      page,
      {
        method: 'POST',
        path: '/tournaments',
        data: {
          name: REJECTED_TOURNAMENT,
          location: DEFAULT_LOCATION,
          start_date: date,
        },
      },
      tournamentCatalogSnapshot,
      'el catálogo de torneos',
    )

    await rejectUnchanged(
      page,
      {
        method: 'POST',
        path: `/competitions/${demo.registrationCompetition.id}/registrations`,
        data: { player_id: unregistered.id },
      },
      () => sportingSnapshot(DEMO_NAMES.activeTournament, DEMO_NAMES.registrationCompetition),
      'las inscripciones de Singles — Inscripción',
    )

    await rejectUnchanged(
      page,
      {
        method: 'POST',
        path: `/competitions/${demo.registrationCompetition.id}/check-in/bulk`,
        data: { action: 'mark_all_present' },
      },
      () => sportingSnapshot(DEMO_NAMES.activeTournament, DEMO_NAMES.registrationCompetition),
      'las acreditaciones de Singles — Inscripción',
    )

    await rejectUnchanged(
      page,
      {
        method: 'POST',
        path: `/competitions/${demo.registrationCompetition.id}/groups/random-generate`,
        data: { groups_count: 2 },
      },
      async () => ({
        sporting: await sportingSnapshot(DEMO_NAMES.activeTournament, DEMO_NAMES.registrationCompetition),
        structure: await structureSnapshot(DEMO_NAMES.activeTournament, DEMO_NAMES.registrationCompetition),
      }),
      'la generación de grupos de Singles — Inscripción',
    )

    await rejectUnchanged(
      page,
      {
        method: 'POST',
        path: `/competitions/${preparedBracket.id}/bracket`,
        data: { name: 'Llave prohibida' },
      },
      async () => ({
        sporting: await sportingSnapshot(PREP_TOURNAMENT, PREP_BRACKET),
        structure: await structureSnapshot(PREP_TOURNAMENT, PREP_BRACKET),
      }),
      'la generación de llave preparada',
    )

    const beforeSetGame = await gameState(page, demo.pendingGame.id)
    const beforeSetStandings = await groupStandings(page, pendingGame.group_id)
    const beforeSetSporting = await sportingSnapshot(
      DEMO_NAMES.activeTournament,
      DEMO_NAMES.groupsInProgressCompetition,
    )
    await apiRequest(page, {
      method: 'POST',
      path: `/games/${demo.pendingGame.id}/sets`,
      data: {
        set_number: 1,
        player1_score: 11,
        player2_score: 5,
      },
      expectedStatus: 403,
    })
    const afterSetGame = await gameState(page, demo.pendingGame.id)
    assertUnchanged(beforeSetGame, afterSetGame, 'el partido pendiente')
    expect(afterSetGame.sets).toEqual(beforeSetGame.sets)
    expect(afterSetGame.sets_won).toEqual(beforeSetGame.sets_won)
    expect(afterSetGame.winner_entry_id).toBe(beforeSetGame.winner_entry_id)
    expect(afterSetGame.status).toBe(beforeSetGame.status)
    assertUnchanged(beforeSetStandings, await groupStandings(page, pendingGame.group_id), 'la clasificación del grupo')
    assertUnchanged(
      beforeSetSporting,
      await sportingSnapshot(DEMO_NAMES.activeTournament, DEMO_NAMES.groupsInProgressCompetition),
      'el estado deportivo de grupos en progreso',
    )

    await rejectUnchanged(
      page,
      {
        method: 'POST',
        path: `/games/${demo.correctableGame.id}/corrections`,
        data: {
          reason: 'Intento de corrección sin permiso de jugador',
          sets: setsOf(correctableGame),
        },
      },
      async () => ({
        game: await gameState(page, demo.correctableGame.id),
        sporting: await sportingSnapshot(DEMO_NAMES.activeTournament, DEMO_NAMES.groupsInProgressCompetition),
      }),
      'el partido corregible',
    )

    await rejectUnchanged(
      page,
      {
        method: 'POST',
        path: `/team-tie-games/${lineup.id}/lineup`,
        data: lineup.payload,
      },
      () => teamSnapshot(DEMO_NAMES.activeTournament, DEMO_NAMES.teamCompetition),
      'las alineaciones de equipos',
    )

    await rejectUnchanged(
      page,
      {
        method: 'POST',
        path: '/rankings',
        data: {
          name: REJECTED_RANKING,
          competition_type: 'singles',
          season: '2028',
          active: false,
          category_id: null,
        },
      },
      () => rankingsSnapshot(page),
      'los rankings',
    )
    expect((await rankingsSnapshot(page)).some((item) => item.name === REJECTED_RANKING)).toBe(false)

    await apiRequest(page, { path: '/audit-logs', expectedStatus: 403 })
    await apiRequest(page, { path: '/rating-systems', expectedStatus: 403 })

    expect((await listTournaments()).names).not.toContain(REJECTED_TOURNAMENT)
    expect((await playingTablesSnapshot(page, demo.activeTournament.id)).length).toBeGreaterThan(0)
  })

  await finish()

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})
