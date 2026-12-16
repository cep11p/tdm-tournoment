import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { authorizationArtifacts } from '../support/authorizationArtifacts.js'
import { expect, test } from '../support/authorizationFixture.js'
import { apiRequest, collectionData } from '../support/apiSession.js'
import { DEMO_NAMES, resolveDemoCatalog, uniqueMatch } from '../support/demoCatalog.js'
import { PLAYERS, planFromSemifinals } from '../support/directKnockout.js'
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
import { closeRecordedBracketResult, closeRecordedGroupResult, openBracketResult, saveStraightSets } from '../support/resultsUi.js'
import {
  checkInCard,
  defineRubberLineup,
  expectTeamResultContext,
  markTeamMembersPresent,
  openGroupTie,
  openRubberResult,
  registerTeam,
  rubberCard,
} from '../support/teamsUi.js'
import { lineupFor, TEAMS } from '../support/teamRoster.js'
import {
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
  fillTeamSetup,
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
  bracketArticle,
  executionDate,
  matchupLabel,
  openSection,
  resultDialog,
} from '../support/ui.js'

test.use({
  ...authorizationArtifacts,
  video: 'off',
})

const PREP_TOURNAMENT = 'R3 Preparación'
const PREP_GROUPS = 'R3 Grupos'
const PREP_BRACKET = 'R3 Directa'
const PREP_ADVANCE = 'R3 Avance'
const PREP_TEAMS = 'R3 Equipos'
const REJECTED_TOURNAMENT = 'R3 Torneo prohibido'
const MANAGEMENT_PERMISSIONS = [
  'tournaments.manage',
  'competitions.manage',
  'players.manage',
  'registrations.manage',
  'groups.manage',
  'groups.regenerate',
  'matches.create',
  'matches.delete',
  'matches.correct_result',
  'brackets.manage',
  'brackets.advance_round',
  'catalog.manage',
  'rankings.manage',
  'ratings.manage',
  'audit.view',
  'users.manage',
]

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
}

async function createSinglesCompetition(page, tournamentId, name, format) {
  const dialog = await openCreateCompetitionDialog(page)

  if (format === 'groups_knockout') {
    await fillCompetitionForm(dialog, {
      name,
      category: 'Libre',
      type: 'singles',
      format: 'groups_knockout',
      pointsPerSet: '11',
      qualifiedPerGroup: '2',
      thirdPlace: 'playoff',
      bestOf: { groupStage: '3', knockoutStage: '3', semifinal: '3', final: '3' },
    })
  } else {
    await fillCompetitionBasics(dialog, { name, category: 'Libre', type: 'singles' })
    await dialog.locator('#competition-format').selectOption('knockout_direct')
    await fillCompetitionRules(dialog, {
      format: 'knockout_direct',
      pointsPerSet: '11',
      thirdPlace: 'playoff',
      bestOf: { knockoutStage: '3', semifinal: '3', final: '3' },
    })
  }

  await saveCompetition(dialog)
  return competitionByName(page, tournamentId, name)
}

async function gotoAndSettleProfile(page, path) {
  const profileLoaded = page
    .waitForResponse((response) => {
      try {
        return new URL(response.url()).pathname === '/api/v1/me'
      } catch {
        return false
      }
    }, { timeout: 10_000 })
    .catch(() => null)

  await page.goto(path)
  await profileLoaded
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

async function prepareOrganizerResources(page, date) {
  await loginAsRole(page, 'organizer')
  await openNav(page, 'Torneos', 'Torneos')
  await createTournament(page, { name: PREP_TOURNAMENT, location: DEFAULT_LOCATION, date })
  const tournament = await tournamentByName(page, PREP_TOURNAMENT)
  await openTournamentByName(page, PREP_TOURNAMENT)

  const groupsCompetition = await createSinglesCompetition(page, tournament.id, PREP_GROUPS, 'groups_knockout')
  await openCompetitionByName(page, PREP_GROUPS)
  await registerPlayers(page, PREP_GROUPS, PLAYERS)
  await page.getByRole('navigation', { name: 'breadcrumb' }).getByRole('link', { name: PREP_GROUPS, exact: true }).click()
  await expect(page.getByRole('heading', { name: PREP_GROUPS, exact: true })).toBeVisible()
  await openSection(page, /Check-in/)
  await markAllPresent(page)
  const groupsDialog = await openGenerateGroupsDialog(page)
  await confirmGenerateGroups(groupsDialog)

  await openNav(page, 'Torneos', 'Torneos')
  await openTournamentByName(page, PREP_TOURNAMENT)
  const bracketCompetition = await createSinglesCompetition(page, tournament.id, PREP_BRACKET, 'knockout_direct')
  await openCompetitionByName(page, PREP_BRACKET)
  await registerPlayers(page, PREP_BRACKET, PLAYERS)
  await page.getByRole('navigation', { name: 'breadcrumb' }).getByRole('link', { name: PREP_BRACKET, exact: true }).click()
  await expect(page.getByRole('heading', { name: PREP_BRACKET, exact: true })).toBeVisible()
  await openSection(page, /Check-in/)
  await markAllPresent(page)
  await expect(page.getByText('Lista para generar llave', { exact: true })).toBeVisible()
  await openSection(page, /Llave eliminatoria/)
  await openBracketGeneration(page, PREP_BRACKET)
  await generateBracket(page)
  await expect(page.getByRole('heading', { name: 'Semifinal', exact: true }).first()).toBeVisible()

  await openNav(page, 'Torneos', 'Torneos')
  await openTournamentByName(page, PREP_TOURNAMENT)
  const advanceCompetition = await createSinglesCompetition(page, tournament.id, PREP_ADVANCE, 'knockout_direct')
  await openCompetitionByName(page, PREP_ADVANCE)
  await registerPlayers(page, PREP_ADVANCE, PLAYERS)
  await page.getByRole('navigation', { name: 'breadcrumb' }).getByRole('link', { name: PREP_ADVANCE, exact: true }).click()
  await expect(page.getByRole('heading', { name: PREP_ADVANCE, exact: true })).toBeVisible()
  await openSection(page, /Check-in/)
  await markAllPresent(page)
  await openSection(page, /Llave eliminatoria/)
  await openBracketGeneration(page, PREP_ADVANCE)
  await generateBracket(page)
  await expect(page.getByRole('heading', { name: 'Semifinal', exact: true }).first()).toBeVisible()

  const articles = page.locator('article')
  const pairs = []
  const count = await articles.count()
  for (let index = 0; index < count; index += 1) {
    const text = await articles.nth(index).innerText()
    const present = PLAYERS.filter((name) => text.includes(name))
    if (present.length === 2) {
      pairs.push(present)
    }
  }
  const plan = planFromSemifinals(pairs)
  for (const match of plan.semifinals) {
    const article = bracketArticle(page, match.winner, match.loser)
    await expect(article).toHaveCount(1)
    await openBracketResult(article)
    const dialog = resultDialog(page)
    await expect(dialog).toBeVisible()
    await saveStraightSets(dialog, match.winner)
    await closeRecordedBracketResult(dialog)
  }
  await expect(page.getByRole('button', { name: 'Generar siguiente ronda' })).toBeVisible()

  await openNav(page, 'Torneos', 'Torneos')
  await openTournamentByName(page, PREP_TOURNAMENT)
  const teamDialog = await openCreateCompetitionDialog(page)
  await fillCompetitionBasics(teamDialog, { name: PREP_TEAMS, category: 'Libre', type: 'team' })
  await fillTeamSetup(teamDialog, { teamSize: '4', teamTieFormatLabel: 'Copa 5' })
  await fillCompetitionRules(teamDialog, {
    format: 'groups_knockout',
    pointsPerSet: '11',
    qualifiedPerGroup: '1',
    thirdPlace: 'none',
    bestOf: { groupStage: '3', knockoutStage: '3', semifinal: '3', final: '3' },
  })
  await saveCompetition(teamDialog)
  await openCompetitionByName(page, PREP_TEAMS)
  await page.getByRole('button', { name: /Participantes/ }).click()
  const listedTeams = page.getByRole('dialog', { name: 'Equipos inscriptos' })
  await listedTeams.getByRole('link', { name: 'Gestionar inscripciones' }).click()
  await expect(page.getByRole('heading', { name: `Equipos inscriptos - ${PREP_TEAMS}` })).toBeVisible()
  await registerTeam(page, TEAMS[0])
  await registerTeam(page, TEAMS[1])
  await page.getByRole('navigation', { name: 'breadcrumb' }).getByRole('link', { name: PREP_TEAMS, exact: true }).click()
  await expect(page.getByRole('heading', { name: PREP_TEAMS, exact: true })).toBeVisible()
  await openSection(page, /Check-in/)
  await markTeamMembersPresent(checkInCard(page, TEAMS[0]), TEAMS[0].members)
  await markTeamMembersPresent(checkInCard(page, TEAMS[1]), TEAMS[1].members)
  const teamGroupsDialog = await openGenerateGroupsDialog(page)
  await teamGroupsDialog.getByRole('spinbutton', { name: 'Cantidad de grupos' }).fill('1')
  await confirmGenerateGroups(teamGroupsDialog)
  await page.getByRole('row').filter({ hasText: 'Grupo A' }).getByRole('link', { name: 'Ver enfrentamientos' }).click()
  await expect(page.getByRole('heading', { name: /Grupo A/ })).toBeVisible()
  const round = page.locator('details').filter({ hasText: 'Ronda 1' })
  if ((await round.getAttribute('open')) === null) {
    await round.locator('summary').click()
  }
  await openGroupTie(page)
  await defineRubberLineup(page, 1)
  await defineRubberLineup(page, 3)
  await expect(page.getByText('Cargando enfrentamiento...')).toHaveCount(0)
  await expect(rubberCard(page, 3)).toContainText(lineupFor('Andes', 3)[0])
  const teamTiePath = new URL(page.url()).pathname

  return { tournament, groupsCompetition, bracketCompetition, advanceCompetition, teamTiePath }
}

test('R3: autorización del scorekeeper', async ({ page, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const { phase, finish } = createPhaseTimer('R3')
  const date = executionDate()
  let demo = null
  let prepared = null
  let pendingGame = null
  let originalSporting = null
  let originalStandings = null

  await phase('preparación', async () => {
    const tournaments = await listTournaments()
    expect(tournaments.database).toBe('tdm_e2e')
    expect(tournaments.names).not.toContain('R1 Admin')
    expect(tournaments.names).not.toContain('R2 Organizador')
    expect(tournaments.names).not.toContain(PREP_TOURNAMENT)
    expect(tournaments.names).toContain(DEMO_NAMES.activeTournament)

    // El catálogo demo no deja grupos sin partidos iniciados ni una llave lista
    // para generarse o avanzar. El organizador prepara esos estados antes del login.
    prepared = await prepareOrganizerResources(page, date)
    const rankings = await rankingsSnapshot(page)
    expect(rankings.some((item) => item.name === 'R1 Ranking')).toBe(false)
    await logoutRole(page)
  })

  await phase('sesión', async () => {
    const profile = await loginAsRole(page, 'scorekeeper')
    expect(profile?.capabilities?.table_allocation_enabled).toBe(false)
    expect(profile.permissions).toContain('matches.record_result')
    for (const permission of MANAGEMENT_PERMISSIONS) {
      expect(profile.permissions).not.toContain(permission)
    }
    await expect(page.getByRole('link', { name: 'Mesas en juego', exact: true })).toHaveCount(0)
    await expect(page.getByText('Scorekeeper TDM')).toBeVisible()
  })

  await phase('consultas', async () => {
    demo = await resolveDemoCatalog(page)

    await openNav(page, 'Torneos', 'Torneos')
    await expect(tournamentRow(page, DEMO_NAMES.activeTournament)).toHaveCount(1)
    await expect(tournamentRow(page, DEMO_NAMES.finishedTournament)).toHaveCount(1)
    await openTournamentByName(page, DEMO_NAMES.activeTournament)
    await expect(competitionRow(page, DEMO_NAMES.groupsInProgressCompetition)).toHaveCount(1)
    await expect(competitionRow(page, DEMO_NAMES.bracketCompetition)).toHaveCount(1)

    await openCompetitionByName(page, DEMO_NAMES.groupsInProgressCompetition)
    await openSection(page, /Fase de grupos/)
    await expect(page.getByRole('row').filter({ hasText: DEMO_NAMES.groupA })).toHaveCount(1)
    await page.getByRole('row').filter({ hasText: DEMO_NAMES.groupA }).getByRole('link', { name: 'Ver partidos' }).click()
    await expect(page.getByRole('heading', { name: new RegExp(DEMO_NAMES.groupA) })).toBeVisible()
    await expect(page.getByText('Carlos Perez').first()).toBeVisible()

    await openNav(page, 'Torneos', 'Torneos')
    await openTournamentByName(page, DEMO_NAMES.activeTournament)
    await openCompetitionByName(page, DEMO_NAMES.bracketCompetition)
    await openSection(page, /Llave eliminatoria/)
    await page.getByRole('link', { name: /Ver llave|Llave eliminatoria/ }).first().click()
    await expect(page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${DEMO_NAMES.bracketCompetition}`) })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Semifinal', exact: true }).first()).toBeVisible()

    await openNav(page, 'Rankings', 'Rankings')
    await expect(page.getByText(DEMO_NAMES.singlesRanking, { exact: true })).toBeVisible()
    const rankingRow = page.getByRole('row').filter({
      has: page.getByText(DEMO_NAMES.singlesRanking, { exact: true }),
    })
    await rankingRow.getByRole('link', { name: 'Ver ranking' }).click()
    await expect(page.getByRole('heading', { name: DEMO_NAMES.singlesRanking, exact: true })).toBeVisible()
    await expect(page.getByText('Cargando ranking...')).toHaveCount(0)
  })

  await phase('registrar resultado', async () => {
    demo = demo ?? (await resolveDemoCatalog(page))
    const pendingResponse = await apiRequest(page, {
      path: `/games/${demo.pendingGame.id}`,
      expectedStatus: 200,
    })
    pendingGame = pendingResponse.body?.data ?? pendingResponse.body
    expect(pendingGame.status).toBe('pending')
    expect(pendingGame.sets ?? []).toHaveLength(0)

    originalSporting = await sportingSnapshot(
      DEMO_NAMES.activeTournament,
      DEMO_NAMES.groupsInProgressCompetition,
    )
    originalStandings = await groupStandings(page, pendingGame.group_id)

    await openNav(page, 'Torneos', 'Torneos')
    await openTournamentByName(page, DEMO_NAMES.activeTournament)
    await openCompetitionByName(page, DEMO_NAMES.groupsInProgressCompetition)
    await openSection(page, /Fase de grupos/)
    await page.getByRole('row').filter({ hasText: DEMO_NAMES.groupA }).getByRole('link', { name: 'Ver partidos' }).click()
    await expect(page.getByRole('heading', { name: new RegExp(DEMO_NAMES.groupA) })).toBeVisible()

    const card = await revealGroupGame(page, pendingGame)
    await expect(card.getByRole('button', { name: 'Cargar resultado' })).toBeVisible()
    await card.getByRole('button', { name: 'Cargar resultado' }).click()

    const dialog = resultDialog(page)
    await expect(dialog).toBeVisible()
    const recordedLabel = matchupOf(pendingGame)
    await expect(dialog.getByText(recordedLabel, { exact: true })).toBeVisible()
    const winner = playerName(pendingGame.player1)
    const statuses = []
    const onResponse = (response) => {
      if (response.request().method() !== 'POST') {
        return
      }

      try {
        if (new URL(response.url()).pathname === `/api/v1/games/${pendingGame.id}/sets`) {
          statuses.push(response.status())
        }
      } catch {
        // La URL de una respuesta ajena no forma parte de esta comprobación.
      }
    }
    page.on('response', onResponse)
    await saveStraightSets(dialog, winner)
    await expect(dialog.getByText('Resultado registrado correctamente.')).toBeVisible()
    page.off('response', onResponse)
    expect(statuses.length).toBeGreaterThan(0)
    expect(statuses.every((status) => status === 200)).toBe(true)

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
    expect(afterGame.sets.length).toBe(2)
    const winnerEntry = afterGame.side1?.display_name === winner
      ? afterGame.side1?.competition_entry_id
      : afterGame.side2?.competition_entry_id
    expect(afterGame.winner_entry_id).toBe(winnerEntry)

    const afterStandings = await groupStandings(page, pendingGame.group_id)
    expect(afterStandings).not.toEqual(originalStandings)

    const afterSporting = await sportingSnapshot(
      DEMO_NAMES.activeTournament,
      DEMO_NAMES.groupsInProgressCompetition,
    )
    const afterSportingGame = afterSporting.games.find((game) => game.id === pendingGame.id)
    expect(afterSportingGame.status).toBe('finished')
    expect(afterSportingGame.sets.length).toBe(2)

    for (const game of originalSporting.games) {
      if (game.id === pendingGame.id) {
        continue
      }

      expect(afterSporting.games.find((item) => item.id === game.id)).toEqual(game)
    }
  })

  await phase('restricciones de UI', async () => {
    demo = demo ?? (await resolveDemoCatalog(page))

    await expect(nav(page).filter({ hasText: 'Auditoría' })).toHaveCount(0)
    await expect(nav(page).filter({ hasText: 'Sistemas de rating' })).toHaveCount(0)

    await openNav(page, 'Torneos', 'Torneos')
    await expect(page.getByRole('button', { name: 'Nuevo torneo' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Editar torneo' })).toHaveCount(0)
    await expect(tournamentRow(page, DEMO_NAMES.activeTournament).getByRole('button', { name: 'Editar torneo' })).toHaveCount(0)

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
    await expect(page.getByRole('button', { name: 'Limpiar check-in' })).toHaveCount(0)
    await openSection(page, /Fase de grupos/)
    await expect(page.getByRole('button', { name: 'Generar grupos', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Crear grupo' })).toHaveCount(0)

    await openNav(page, 'Torneos', 'Torneos')
    await openTournamentByName(page, PREP_TOURNAMENT)
    await openCompetitionByName(page, PREP_GROUPS)
    await openSection(page, /Fase de grupos/)
    await expect(page.getByRole('button', { name: 'Regenerar grupos y partidos' })).toHaveCount(0)

    await openNav(page, 'Torneos', 'Torneos')
    await openTournamentByName(page, PREP_TOURNAMENT)
    await openCompetitionByName(page, PREP_BRACKET)
    await openSection(page, /Llave eliminatoria/)
    await page.goto(`/competitions/${prepared.bracketCompetition.id}/bracket`)
    await expect(page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${PREP_BRACKET}`) })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Generar llave eliminatoria' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Generar siguiente ronda' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Cargar resultado' }).first()).toBeVisible()

    const firstLoad = page.getByRole('button', { name: 'Cargar resultado' }).first()
    await firstLoad.click()
    const bracketDialog = resultDialog(page)
    await expect(bracketDialog).toBeVisible()
    const firstBracketLabel = await matchupLabel(bracketDialog)
    const [leftName, rightName] = firstBracketLabel.split(' vs ').map((name) => name.trim())
    const bracketWinner = leftName.localeCompare(rightName, 'es') <= 0 ? leftName : rightName
    await saveStraightSets(bracketDialog, bracketWinner)
    await expect(bracketDialog.getByText('Resultado registrado correctamente.')).toBeVisible()
    await expect(bracketDialog.getByText(/ vs /).first()).not.toHaveText(firstBracketLabel)
    await closeRecordedBracketResult(bracketDialog)
    await expect(page.getByRole('button', { name: 'Generar siguiente ronda' })).toHaveCount(0)

    await page.goto(`/competitions/${prepared.advanceCompetition.id}/bracket`)
    await expect(page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${PREP_ADVANCE}`) })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Generar siguiente ronda' })).toHaveCount(0)

    const correctableResponse = await apiRequest(page, {
      path: `/games/${demo.correctableGame.id}`,
      expectedStatus: 200,
    })
    const correctableGame = correctableResponse.body?.data ?? correctableResponse.body
    await openNav(page, 'Torneos', 'Torneos')
    await openTournamentByName(page, DEMO_NAMES.activeTournament)
    await openCompetitionByName(page, DEMO_NAMES.groupsInProgressCompetition)
    await openSection(page, /Fase de grupos/)
    await page.getByRole('row').filter({ hasText: DEMO_NAMES.groupA }).getByRole('link', { name: 'Ver partidos' }).click()
    await expect(page.getByRole('heading', { name: new RegExp(DEMO_NAMES.groupA) })).toBeVisible()
    const finishedCard = await revealGroupGame(page, correctableGame)
    await finishedCard.getByRole('link', { name: 'Ver detalle' }).click()
    await expect(page.getByRole('heading', { name: matchupOf(correctableGame), exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Corregir resultado' })).toHaveCount(0)

    await gotoAndSettleProfile(page, `/team-ties/${demo.teamTie.id}`)
    await expect(page.getByRole('heading', { level: 1, name: / vs / })).toBeVisible()
    await expect(page.getByText('Cargando enfrentamiento...')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Definir integrantes' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Editar integrantes' })).toHaveCount(0)

    await gotoAndSettleProfile(page, prepared.teamTiePath)
    await expect(page.getByRole('heading', { level: 1, name: / vs / })).toBeVisible()
    await expect(page.getByText('Cargando enfrentamiento...')).toHaveCount(0)
    await expect(page.getByText('Copa 5 · primero en llegar a 3')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Definir integrantes' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Editar integrantes' })).toHaveCount(0)
    await expect(rubberCard(page, 1).getByRole('button', { name: 'Cargar resultado' })).toBeVisible()
    await expect(rubberCard(page, 2).getByRole('button', { name: 'Cargar resultado' })).toHaveCount(0)
    await expect(rubberCard(page, 3).getByRole('button', { name: 'Cargar resultado' })).toBeVisible()

    const teamDialog = await openRubberResult(page, 1, 'Andes')
    await expectTeamResultContext(teamDialog, 1, 'Norte')
    await expect(teamDialog.getByText('Andes')).toBeVisible()
    await expect(teamDialog.getByText('Norte')).toBeVisible()
    await saveStraightSets(teamDialog, 'Andes')
    await expect(teamDialog).toBeVisible()
    await expect(teamDialog.getByText('Resultado registrado correctamente.')).toBeVisible()
    await expectTeamResultContext(teamDialog, 3, 'Andes')
    await expectTeamResultContext(teamDialog, 3, 'Norte')
    await expect(teamDialog.getByText('Partido 2 de 5 · Singles')).toHaveCount(0)
    await expect(teamDialog.getByText(lineupFor('Andes', 2)[0])).toHaveCount(0)
    await expect(rubberCard(page, 1)).toContainText('Finalizado')
    await expect(rubberCard(page, 2)).toContainText('Definir jugadores')
    await saveStraightSets(teamDialog, 'Andes')
    await expect(teamDialog).toBeVisible()
    await expect(teamDialog.getByText('Hay partidos pendientes con integrantes sin definir.')).toBeVisible()
    await expectTeamResultContext(teamDialog, 3, 'Andes')
    await expect(rubberCard(page, 3)).toContainText('Finalizado')
    await expect(page.getByRole('button', { name: 'Definir integrantes' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Editar integrantes' })).toHaveCount(0)
    await teamDialog.getByRole('button', { name: 'Cancelar' }).click()
    await expect(teamDialog).toBeHidden()
    await expect(page.getByRole('button', { name: 'Definir integrantes' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Editar integrantes' })).toHaveCount(0)
    await expect(page.getByText('Cargando enfrentamiento...')).toHaveCount(0)

    await openNav(page, 'Jugadores', 'Jugadores')
    await expect(page.getByRole('link', { name: 'Nuevo jugador' })).toHaveCount(0)
    await page.getByLabel('Buscar jugador').fill('Perez')
    await page.getByRole('button', { name: 'Buscar', exact: true }).click()
    await expect(page.getByRole('cell', { name: 'Carlos Perez', exact: true })).toBeVisible()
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
    await expectForbidden(page, `/tournaments/${demo.activeTournament.id}/competitions/create`)
    await expectForbidden(page, `/competitions/${demo.registrationCompetition.id}/edit`)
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
    const registrationState = await sportingSnapshot(
      DEMO_NAMES.activeTournament,
      DEMO_NAMES.registrationCompetition,
    )
    expect(registrationState.members.some((member) => member.display_name === 'Pablo Romero')).toBe(false)
    expect(registrationState.members.some((member) => member.checked_in === false)).toBe(true)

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
    expect((await listTournaments()).names).not.toContain(REJECTED_TOURNAMENT)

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
        path: `/competitions/${prepared.groupsCompetition.id}/groups/regenerate-random`,
        data: { groups_count: 2 },
      },
      async () => ({
        sporting: await sportingSnapshot(PREP_TOURNAMENT, PREP_GROUPS),
        structure: await structureSnapshot(PREP_TOURNAMENT, PREP_GROUPS),
      }),
      'la regeneración de grupos preparados',
    )

    await rejectUnchanged(
      page,
      {
        method: 'POST',
        path: `/competitions/${prepared.bracketCompetition.id}/bracket`,
        data: { name: 'Llave prohibida' },
      },
      async () => ({
        sporting: await sportingSnapshot(PREP_TOURNAMENT, PREP_BRACKET),
        structure: await structureSnapshot(PREP_TOURNAMENT, PREP_BRACKET),
      }),
      'la generación de llave preparada',
    )

    await rejectUnchanged(
      page,
      {
        method: 'POST',
        path: `/games/${demo.correctableGame.id}/corrections`,
        data: {
          reason: 'Intento de corrección sin permiso de scorekeeper',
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

    assertUnchanged(
      await rankingsSnapshot(page),
      await rankingsSnapshot(page),
      'los rankings',
    )
    expect((await playingTablesSnapshot(page, demo.activeTournament.id)).length).toBeGreaterThan(0)
  })

  await finish()

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})
