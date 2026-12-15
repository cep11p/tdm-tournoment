import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { expectCompetitionStructure } from '../support/competitionStructure.js'
import {
  memberCheckedIn,
  playerRegistered,
  readCompetitionIsolationState,
  sameSportingState,
  sportingState,
  tournamentMetadata,
} from '../support/competitionIsolationState.js'
import {
  expectedClassification as expectedSinglesClassification,
  planFromSemifinals,
  PLAYERS as SINGLES_PLAYERS,
} from '../support/directKnockout.js'
import {
  CHAMPION as DOUBLES_CHAMPION,
  expectedClassification as expectedDoublesClassification,
  PAIR_NAMES,
  PAIRS,
  pairDisplayName,
  planFromGroups,
  rankGroup as rankDoublesGroup,
} from '../support/doublesPairs.js'
import { readFinalStandings } from '../support/finalStandings.js'
import { expect, test } from '../support/fixture.js'
import {
  checkInCard as doublesCheckInCard,
  expectRegisteredPlayersBlocked as expectDoublesPlayersBlocked,
  registerPair,
} from '../support/doublesUi.js'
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
import { listTournaments } from '../support/reset.js'
import { readTeamCompetitionState } from '../support/teamCompetitionState.js'
import {
  CHAMPION as TEAMS_CHAMPION,
  expectedClassification as expectedTeamsClassification,
  lineupFor,
  SLOT_MODALITIES,
  TEAMS,
} from '../support/teamRoster.js'
import {
  checkInCard as teamCheckInCard,
  expectRegisteredPlayersBlocked as expectTeamPlayersBlocked,
  fillLineup,
  markTeamMembersPresent,
  registerTeam,
  rubberCard,
} from '../support/teamsUi.js'
import { createPhaseTimer } from '../support/timing.js'
import {
  confirmCloseTournament,
  confirmGenerateGroups,
  confirmSinglesRegistration,
  createTournament,
  expectTournamentClosed,
  fillCompetitionBasics,
  fillCompetitionForm,
  fillCompetitionRules,
  fillTeamSetup,
  findSinglesPlayerRow,
  generateBracket,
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
  escapeRegExp,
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

const TOURNAMENT = 'S5 Mixto'
const SINGLES = 'Singles S5'
const DOUBLES = 'Dobles S5'
const TEAMS_COMPETITION = 'Equipos S5'
const EMPTY = 'Sin actividad S5'
const LOCATION = DEFAULT_LOCATION
const ACTIVE_TEAMS = TEAMS.slice(0, 2)
const COMPETITIONS = [SINGLES, DOUBLES, TEAMS_COMPETITION, EMPTY]

async function readAllStates() {
  const states = {}

  for (const name of COMPETITIONS) {
    states[name] = await readCompetitionIsolationState(TOURNAMENT, name)
  }

  return states
}

function expectUnchanged(before, after, names) {
  for (const name of names) {
    expect(sameSportingState(before[name], after[name]), `${name} conservó su estado deportivo`).toBe(true)
    expect(sportingState(after[name])).toEqual(sportingState(before[name]))
  }
}

function expectOthersUnchanged(before, after, operated) {
  expectUnchanged(
    before,
    after,
    COMPETITIONS.filter((name) => name !== operated),
  )
}

async function goToTournament(page, tournamentId) {
  if (await page.getByRole('heading', { name: TOURNAMENT, exact: true }).isVisible()) {
    return
  }

  const crumb = page
    .getByRole('navigation', { name: 'breadcrumb' })
    .locator(`a[href="/tournaments/${tournamentId}"]`)

  if ((await crumb.count()) > 0) {
    await crumb.click()
    await expect(page.getByRole('heading', { name: TOURNAMENT, exact: true })).toBeVisible()
    return
  }

  await backToTournament(page, TOURNAMENT)
}

async function openCompetition(page, tournamentId, name) {
  await goToTournament(page, tournamentId)
  await openCompetitionByName(page, name)
}

async function expectCompetitionStatus(page, label) {
  await expect(page.getByText(label, { exact: true }).first()).toBeVisible()
}

async function expectRowStatus(page, tournamentId, name, label) {
  await goToTournament(page, tournamentId)
  await expect(competitionRow(page, name)).toContainText(label)
}

function summaryCount(dialog, label) {
  return dialog
    .locator('dt')
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator('xpath=following-sibling::dd[1]')
}

async function expectCloseSummary(dialog, { competitions, completed, unused, pending }) {
  await expect(summaryCount(dialog, 'Competencias')).toHaveText(String(competitions))
  await expect(summaryCount(dialog, 'Completadas')).toHaveText(String(completed))
  await expect(summaryCount(dialog, 'Sin actividad')).toHaveText(String(unused))
  await expect(summaryCount(dialog, 'Pendientes')).toHaveText(String(pending))
}

async function readSemifinalPairs(page) {
  const articles = page.locator('article')
  const count = await articles.count()
  const pairs = []

  for (let index = 0; index < count; index += 1) {
    const text = await articles.nth(index).innerText()
    const present = SINGLES_PLAYERS.filter((name) => text.includes(name))

    if (present.length === 2) {
      pairs.push(present)
    }
  }

  return pairs
}

async function playSinglesMatch(page, match) {
  const article = bracketArticle(page, match.winner, match.loser)
  await expect(article).toHaveCount(1)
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

async function readDoublesGroupNames(page) {
  const names = []

  for (const name of PAIR_NAMES) {
    if ((await page.getByRole('cell', { name: new RegExp(escapeRegExp(name)) }).count()) > 0) {
      names.push(name)
    }
  }

  return names
}

async function expectGroupWinner(page, name) {
  const winner = page.getByText(`Ganador: ${name}`)

  if (!(await winner.isVisible())) {
    await page.getByText('Ronda 1', { exact: true }).click()
  }

  await expect(winner).toBeVisible()
}

async function openDoublesGroup(page, groupName) {
  await openSection(page, /Fase de grupos/)
  const row = page.getByRole('row').filter({ hasText: groupName })
  const viewMatches = row.getByRole('link', { name: 'Ver partidos' })

  if ((await viewMatches.count()) > 0) {
    await viewMatches.click()
  } else {
    await row.getByRole('link', { name: 'Abrir grupo' }).click()
  }

  await expect(page.getByRole('heading', { name: new RegExp(groupName) })).toBeVisible()
}

async function playDoublesGroup(page, { split }) {
  await expect(page.getByRole('columnheader', { name: 'Participante' })).toBeVisible()
  const names = await readDoublesGroupNames(page)
  expect(names).toHaveLength(2)
  const ranked = rankDoublesGroup(names)

  await openFirstGroupResult(page)

  const dialog = resultDialog(page)
  await expect(dialog).toBeVisible()
  const label = await matchupLabel(dialog)
  const [left, right] = label.split(' vs ').map((name) => name.trim())
  expect([left, right].sort()).toEqual([...names].sort())

  const winner = ranked.first
  await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()

  if (split) {
    await saveSplitOpening(dialog, winner)
    await expect(dialog.getByText(label, { exact: true })).toBeVisible()
    await expect(dialog.getByText('Este partido ya tiene resultado')).toHaveCount(0)
    await expect(dialog.locator('[data-score-input]').nth(0)).toBeDisabled()
    await expect(dialog.locator('[data-score-input]').nth(4)).toBeEnabled()
    const tally = await lockedOpeningTally(dialog)
    expect(tally.leftSets).toBe(1)
    expect(tally.rightSets).toBe(1)
    await saveSplitDecider(dialog, winner)
  } else {
    await saveStraightSets(dialog, winner)
  }

  await expect(dialog.getByText('Resultado registrado correctamente.')).toBeVisible()
  await expect(dialog.getByText('Este partido ya tiene resultado')).toBeVisible()
  await closeRecordedGroupResult(dialog)

  await expect(page.getByText('Todos los partidos finalizados')).toBeVisible()
  await expectStanding(page, ranked.first, { position: 1, won: 1, lost: 0, status: 'Clasifica' })
  await expectStanding(page, ranked.second, { position: 2, won: 0, lost: 1, status: 'Eliminado' })

  if (split) {
    await expect(page.getByText(/Detalle: (?:11-5, 5-11, 11-5|5-11, 11-5, 5-11)/)).toHaveCount(1)
  } else {
    await expect(page.getByText(/Detalle: (?:11-5, 11-5|5-11, 5-11)/)).toHaveCount(1)
  }

  return { ...ranked, names }
}

async function playDoublesFinal(page, match) {
  const article = bracketArticle(page, match.winner, match.loser)
  await expect(article).toHaveCount(1)
  await expectOrigins(article, match.origins)
  await openBracketResult(article)

  const dialog = resultDialog(page)
  await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()
  await saveStraightSets(dialog, match.winner)
  await closeRecordedBracketResult(dialog)
  await expect(article).toContainText(`Ganador: ${match.winner}`)
}

async function openTeamsFinal(page) {
  await openSection(page, /Llave eliminatoria/)
  await page.getByRole('link', { name: 'Ver llave', exact: true }).click()
  await expect(page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${TEAMS_COMPETITION}`) })).toBeVisible()

  const article = bracketArticle(page, 'Andes', 'Norte')
  await expect(article).toHaveCount(1)
  await article.locator('details summary').click()
  await article.getByRole('link', { name: 'Ver enfrentamiento' }).click()
  await expect(page.getByText('Copa 5 · primero en llegar a 3')).toBeVisible()
}

async function expectTieScore(page, winner, loser, winnerWins, loserWins) {
  const optionA = `${winner} ${winnerWins} - ${loserWins} ${loser}`
  const optionB = `${loser} ${loserWins} - ${winnerWins} ${winner}`
  const header = await page.locator('main header').innerText()
  expect(header.includes(optionA) || header.includes(optionB)).toBe(true)
}

async function openSinglesBracket(page) {
  await openSection(page, /Llave eliminatoria/)
  const generate = page.getByRole('link', { name: 'Generar llave', exact: true })

  if ((await generate.count()) > 0) {
    await generate.click()
  } else {
    await page.getByRole('link', { name: 'Ver llave', exact: true }).click()
  }

  await expect(page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${SINGLES}`) })).toBeVisible()
}

async function openDoublesBracket(page) {
  await openSection(page, /Llave eliminatoria/)
  const generate = page.getByRole('link', { name: 'Generar llave', exact: true })

  if ((await generate.count()) > 0) {
    await generate.click()
  } else {
    await page.getByRole('link', { name: 'Ver llave', exact: true }).click()
  }

  await expect(page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${DOUBLES}`) })).toBeVisible()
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
    'Registrar pareja',
    'Inscripción',
    'Generar grupos',
    'Regenerar grupos y partidos',
    'Generar llave',
    'Generar llave eliminatoria',
    'Finalizar torneo',
    'Nueva competencia',
    'Agregar participante',
    'Editar competencia',
    'Editar',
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

  const editCompetition = page.getByRole('button', { name: 'Editar competencia', exact: true })

  if ((await editCompetition.count()) > 0 && (await editCompetition.first().isEnabled())) {
    visible.push(`${surface}: Editar competencia habilitado`)
  }

  return visible
}

function expectEmptyCompetition(state) {
  expect(state.entries).toEqual([])
  expect(state.members).toEqual([])
  expect(state.groups).toEqual([])
  expect(state.games).toEqual([])
  expect(state.team_ties).toEqual([])
  expect(state.origins).toEqual([])
  expect(state.standings).toEqual([])
  expect(state.competition.status_code).toBe('no_groups')
}

function lineupOf(tie, teamName, slot) {
  const rubber = tie.rubbers.find((item) => item.slot_order === slot)
  return tie.entry1 === teamName ? rubber.lineup.entry1 : rubber.lineup.entry2
}

function sortedNames(names) {
  return [...names].sort((left, right) => left.localeCompare(right, 'es', { sensitivity: 'base' }))
}

async function playTeamRubber(page, { slot, winner, split }) {
  const card = rubberCard(page, slot)
  await expect(card).toContainText(`${slot}.`)
  await card.getByRole('button', { name: 'Definir integrantes' }).click()
  await fillLineup(page, slot, { observeDuplicate: slot === 3 })

  for (const name of [...lineupFor(winner, slot)]) {
    await expect(card).toContainText(name)
  }

  await expect(card.getByRole('button', { name: 'Cargar resultado' })).toBeVisible()
  await openScopedResult(card)

  const dialog = resultDialog(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText(`Partido ${slot} de 5 · ${slot === 3 ? 'Dobles' : 'Singles'}`)).toBeVisible()
  await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()

  if (split) {
    await saveSplitOpening(dialog, winner)
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('Resultado registrado correctamente.')).toBeVisible()
    await expect(card).toContainText('En juego')
    await expect(dialog.locator('[data-score-input]').nth(0)).toBeDisabled()
    await saveSplitDecider(dialog, winner)
  } else {
    await saveStraightSets(dialog, winner)
  }

  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Resultado registrado correctamente.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog).toBeHidden()
  await expect(card).toContainText('Finalizado')
}

test('S5: convivencia operativa de múltiples competencias', async ({ page, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const { phase, finish } = createPhaseTimer('S5')
  const date = executionDate()
  let tournamentId = null
  let singlesPlan = null
  let doublesPlan = null
  let doublesGroups = {}
  let beforeCloseStandings = {}
  const postCloseActions = []
  const groupDraws = []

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
    expect(catalog.names).not.toContain('S4 Equipos')

    await openTournamentByName(page, TOURNAMENT)
    const match = /\/tournaments\/(\d+)/.exec(new URL(page.url()).pathname)
    expect(match).not.toBeNull()
    tournamentId = Number(match[1])
  })

  await phase('competencias', async () => {
    let dialog = await openCreateCompetitionDialog(page)
    await fillCompetitionBasics(dialog, { name: SINGLES, category: 'Libre', type: 'singles' })
    await dialog.locator('#competition-format').selectOption('knockout_direct')
    await fillCompetitionRules(dialog, {
      format: 'knockout_direct',
      pointsPerSet: '11',
      thirdPlace: 'playoff',
      bestOf: { knockoutStage: '3', semifinal: '3', final: '3' },
    })
    await saveCompetition(dialog)
    await expect(competitionRow(page, SINGLES)).toContainText('Eliminación directa')
    await expect(competitionRow(page, SINGLES)).toContainText('Esperando inscriptos')

    dialog = await openCreateCompetitionDialog(page)
    await fillCompetitionForm(dialog, {
      name: DOUBLES,
      category: 'Libre',
      type: 'doubles',
      format: 'groups_knockout',
      pointsPerSet: '11',
      qualifiedPerGroup: '1',
      thirdPlace: 'none',
      bestOf: { groupStage: '3', knockoutStage: '3', semifinal: '3', final: '3' },
    })
    await saveCompetition(dialog)
    await expect(competitionRow(page, DOUBLES)).toContainText('Sin grupos')
    await expect(competitionRow(page, DOUBLES)).toContainText('Dobles')

    dialog = await openCreateCompetitionDialog(page)
    await fillCompetitionBasics(dialog, { name: TEAMS_COMPETITION, category: 'Libre', type: 'team' })
    await fillTeamSetup(dialog, { teamSize: '4', teamTieFormatLabel: 'Copa 5' })
    await dialog.locator('#competition-format').selectOption('knockout_direct')
    await fillCompetitionRules(dialog, {
      format: 'knockout_direct',
      pointsPerSet: '11',
      thirdPlace: 'none',
      bestOf: { knockoutStage: '3', semifinal: '3', final: '3' },
    })
    await saveCompetition(dialog)
    await expect(competitionRow(page, TEAMS_COMPETITION)).toContainText('Eliminación directa')
    await expect(competitionRow(page, TEAMS_COMPETITION)).toContainText('Equipos')

    dialog = await openCreateCompetitionDialog(page)
    await fillCompetitionForm(dialog, {
      name: EMPTY,
      category: 'Libre',
      type: 'singles',
      format: 'groups_knockout',
      pointsPerSet: '11',
      qualifiedPerGroup: '2',
      thirdPlace: 'none',
      bestOf: { groupStage: '3', knockoutStage: '3', semifinal: '3', final: '3' },
    })
    await saveCompetition(dialog)
    await expect(competitionRow(page, EMPTY)).toContainText('Sin grupos')
    await expect(competitionRow(page, EMPTY)).toContainText('Sin actividad')

    for (const name of COMPETITIONS) {
      await expect(competitionRow(page, name)).toHaveCount(1)
    }

    const created = await readAllStates()
    expectEmptyCompetition(created[EMPTY])
    expect(created[SINGLES].entries).toEqual([])
    expect(created[DOUBLES].entries).toEqual([])
    expect(created[TEAMS_COMPETITION].entries).toEqual([])
    expect(tournamentMetadata(created[SINGLES]).status).toBe('draft')
    expect(tournamentMetadata(created[SINGLES]).closed_at).toBeNull()
    expect(tournamentMetadata(created[SINGLES]).id).toBe(tournamentId)
  })

  await phase('inscripción', async () => {
    await openCompetition(page, tournamentId, SINGLES)
    const singlesDialog = await openSinglesRegistration(page, SINGLES)

    for (const player of SINGLES_PLAYERS) {
      const playerRow = await findSinglesPlayerRow(singlesDialog, player)
      await playerRow.getByRole('checkbox').check()
    }

    await expect(singlesDialog.getByText('4 seleccionados')).toBeVisible()
    await confirmSinglesRegistration(singlesDialog)

    for (const player of SINGLES_PLAYERS) {
      await expect(page.getByText(player, { exact: true })).toBeVisible()
    }

    await openCompetition(page, tournamentId, DOUBLES)
    await page.getByRole('button', { name: /Participantes/ }).click()
    const listedPairs = page.getByRole('dialog', { name: 'Parejas inscriptos' })
    await listedPairs.getByRole('link', { name: 'Gestionar inscripciones' }).click()
    await expect(page.getByRole('heading', { name: `Parejas inscriptos - ${DOUBLES}` })).toBeVisible()

    await page.getByRole('button', { name: 'Registrar pareja' }).click()
    const pairDialog = page.getByRole('dialog', { name: 'Registrar pareja' })
    await pairDialog.getByLabel('Buscar jugador').fill('Perez')
    await pairDialog.getByRole('button', { name: 'Buscar', exact: true }).click()
    const carlosRow = pairDialog.locator('li').filter({ hasText: 'Carlos Perez' })
    await expect(carlosRow).toBeVisible()
    await expect(carlosRow).not.toContainText('Ya inscripto')
    await expect(carlosRow.getByRole('button', { name: 'Seleccionar' })).toBeVisible()
    await pairDialog.getByRole('button', { name: 'Cancelar' }).click()
    await expect(pairDialog).toBeHidden()

    await registerPair(page, PAIRS[0], { checkDuplicateSelection: true })
    await expectDoublesPlayersBlocked(page)

    for (const pair of PAIRS.slice(1)) {
      await registerPair(page, pair)
    }

    for (const pair of PAIRS) {
      await expect(page.getByText(pairDisplayName(pair), { exact: true })).toBeVisible()
    }

    await openCompetition(page, tournamentId, TEAMS_COMPETITION)
    await page.getByRole('button', { name: /Participantes/ }).click()
    const listedTeams = page.getByRole('dialog', { name: 'Equipos inscriptos' })
    await listedTeams.getByRole('link', { name: 'Gestionar inscripciones' }).click()
    await expect(page.getByRole('heading', { name: `Equipos inscriptos - ${TEAMS_COMPETITION}` })).toBeVisible()

    await registerTeam(page, ACTIVE_TEAMS[0], { checkDuplicateSelection: true })
    await expectTeamPlayersBlocked(page)
    await registerTeam(page, ACTIVE_TEAMS[1])
    await expect(page.locator('article').filter({ hasText: 'Andes' })).toContainText('Carlos Perez')
    await expect(page.locator('article').filter({ hasText: 'Norte' })).toContainText('Luis Lopez')

    const registered = await readAllStates()
    expect(playerRegistered(registered[SINGLES], 'Carlos Perez')).toBe(true)
    expect(playerRegistered(registered[DOUBLES], 'Carlos Perez')).toBe(true)
    expect(playerRegistered(registered[TEAMS_COMPETITION], 'Carlos Perez')).toBe(true)
    expect(registered[SINGLES].entries).toHaveLength(4)
    expect(registered[DOUBLES].entries).toHaveLength(4)
    expect(registered[TEAMS_COMPETITION].entries).toHaveLength(2)
    expect(registered[SINGLES].members.every((member) => member.checked_in === false)).toBe(true)
    expect(registered[DOUBLES].members.every((member) => member.checked_in === false)).toBe(true)
    expect(registered[TEAMS_COMPETITION].members.every((member) => member.checked_in === false)).toBe(true)
    expectEmptyCompetition(registered[EMPTY])
  })

  await phase('acreditación parcial singles', async () => {
    const before = await readAllStates()
    await openCompetition(page, tournamentId, SINGLES)
    await openSection(page, /Check-in/)
    const carlos = page.getByRole('listitem').filter({ hasText: 'Carlos Perez' })
    await carlos.getByRole('button', { name: 'Carlos Perez' }).click()
    await expect(carlos).toContainText('Presente')
    await expect(page.getByText('Presente', { exact: true })).toHaveCount(1)

    const after = await readAllStates()
    expect(memberCheckedIn(after[SINGLES], 'Carlos Perez').checked_in).toBe(true)
    expect(memberCheckedIn(after[SINGLES], 'Carlos Perez').checked_in_at).not.toBeNull()
    expect(memberCheckedIn(after[DOUBLES], 'Carlos Perez').checked_in).toBe(false)
    expect(memberCheckedIn(after[DOUBLES], 'Carlos Perez').checked_in_at).toBeNull()
    expect(memberCheckedIn(after[TEAMS_COMPETITION], 'Carlos Perez').checked_in).toBe(false)
    expect(memberCheckedIn(after[TEAMS_COMPETITION], 'Carlos Perez').checked_in_at).toBeNull()
    expectOthersUnchanged(before, after, SINGLES)
    expectEmptyCompetition(after[EMPTY])

    await openCompetition(page, tournamentId, DOUBLES)
    await openSection(page, /Check-in/)
    await expect(page.getByText('0 presentes · 8 pendientes')).toBeVisible()
    const pairCard = doublesCheckInCard(page, PAIRS[0])
    await expect(pairCard).toContainText('Pendientes')

    await openCompetition(page, tournamentId, TEAMS_COMPETITION)
    await openSection(page, /Check-in/)
    await expect(page.getByText('0 presentes · 8 pendientes')).toBeVisible()
    await expect(teamCheckInCard(page, ACTIVE_TEAMS[0])).toContainText('0 de 4 presentes')
  })

  await phase('acreditación singles', async () => {
    const before = await readAllStates()
    await openCompetition(page, tournamentId, SINGLES)
    await openSection(page, /Check-in/)
    await markAllPresent(page)
    await expect(page.getByText('Presente', { exact: true })).toHaveCount(4)

    const after = await readAllStates()
    expect(after[SINGLES].members.every((member) => member.checked_in)).toBe(true)
    expect(after[DOUBLES].members.every((member) => member.checked_in === false)).toBe(true)
    expect(after[TEAMS_COMPETITION].members.every((member) => member.checked_in === false)).toBe(true)
    expectOthersUnchanged(before, after, SINGLES)
  })

  await phase('llave singles', async () => {
    const before = await readAllStates()
    await openCompetition(page, tournamentId, SINGLES)
    await expectCompetitionStatus(page, 'Lista para generar llave')
    await openBracketGeneration(page, SINGLES)
    await generateBracket(page)
    await expect(summaryValue(page, 'Tamaño')).toHaveText('4')
    await expect(summaryValue(page, 'Ronda inicial')).toHaveText('Semifinal')
    await expect(summaryValue(page, 'Partidos')).toHaveText('2')

    const pairs = await readSemifinalPairs(page)
    expect(pairs).toHaveLength(2)
    singlesPlan = planFromSemifinals(pairs)
    expect(singlesPlan.final.winner).toBe('Carlos Perez')

    const after = await readAllStates()
    expect(after[SINGLES].competition.status_code).toBe('knockout_in_progress')
    expect(after[SINGLES].games.filter((game) => game.stage === 'bracket')).toHaveLength(2)
    expect(after[DOUBLES].groups).toEqual([])
    expect(after[TEAMS_COMPETITION].team_ties).toEqual([])
    expectOthersUnchanged(before, after, SINGLES)
    await expectCompetitionStructure(TOURNAMENT, SINGLES, {
      format: 'knockout_direct',
      groups: 0,
      entries: 0,
      groupGames: 0,
      origins: 0,
      bracketGames: 2,
    })
  })

  await phase('semifinal parcial singles', async () => {
    const before = await readAllStates()
    await playSinglesMatch(page, singlesPlan.semifinals[0])
    await expect(
      bracketArticle(page, singlesPlan.semifinals[0].winner, singlesPlan.semifinals[0].loser),
    ).toContainText(`Ganador: ${singlesPlan.semifinals[0].winner}`)

    const after = await readAllStates()
    const finished = after[SINGLES].games.filter((game) => game.status === 'finished')
    const pending = after[SINGLES].games.filter((game) => game.status === 'pending')
    expect(finished).toHaveLength(1)
    expect(pending).toHaveLength(1)
    expect(finished[0].winner).toBe(singlesPlan.semifinals[0].winner)
    expect(finished[0].sets_count).toBe(2)
    expectOthersUnchanged(before, after, SINGLES)
    expect(after[SINGLES].competition.status_code).toBe('knockout_in_progress')
  })

  await phase('cierre bloqueado 1', async () => {
    await goToTournament(page, tournamentId)
    await expect(page.getByText('Borrador', { exact: true })).toBeVisible()
    const before = await readAllStates()
    const dialog = await openCloseTournamentDialog(page)
    await expectCloseSummary(dialog, { competitions: 4, completed: 0, unused: 1, pending: 3 })
    await expect(dialog.getByText('Competencias pendientes')).toBeVisible()
    await expect(dialog.getByText(SINGLES)).toBeVisible()
    await expect(dialog.getByText(DOUBLES)).toBeVisible()
    await expect(dialog.getByText(TEAMS_COMPETITION)).toBeVisible()
    await expect(dialog.getByText(EMPTY)).toHaveCount(0)

    diagnostics.allowExpectedCloseRejection({ tournamentId, attempt: 1 })
    const responsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return response.request().method() === 'POST' && url.pathname === `/api/v1/tournaments/${tournamentId}/close`
    })
    await dialog.getByRole('checkbox', { name: /modificaciones deportivas/ }).check()
    await dialog.getByRole('button', { name: 'Finalizar torneo' }).click()
    const response = await responsePromise
    expect(response.status()).toBe(422)
    expect(response.request().method()).toBe('POST')
    expect(new URL(response.url()).pathname).toBe(`/api/v1/tournaments/${tournamentId}/close`)
    const body = await response.json()
    const message = 'No se puede finalizar el torneo porque la competencia «Singles S5» no está finalizada.'
    expect(body.errors.tournament[0]).toBe(message)
    await expect(dialog.getByText(message)).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Borrador', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Finalizar torneo' })).toBeVisible()

    const after = await readAllStates()
    expect(tournamentMetadata(after[SINGLES]).status).toBe('draft')
    expect(tournamentMetadata(after[SINGLES]).closed_at).toBeNull()
    expectUnchanged(before, after, COMPETITIONS)
  })

  await phase('acreditación y grupos de dobles', async () => {
    const before = await readAllStates()
    await openCompetition(page, tournamentId, DOUBLES)
    await openSection(page, /Check-in/)
    await expect(page.getByText('0 presentes · 8 pendientes')).toBeVisible()

    for (const pair of PAIRS) {
      const card = doublesCheckInCard(page, pair)
      await card.getByRole('button', { name: pair.members[0] }).click()
      await expect(card).toContainText('Pareja incompleta')
      await card.getByRole('button', { name: pair.members[1] }).click()
      await expect(card).toContainText('Pareja presente')
    }

    await expect(page.getByText('Pareja presente', { exact: true })).toHaveCount(4)

    const dialog = await openGenerateGroupsDialog(page)
    await expect(dialog.getByRole('spinbutton', { name: 'Cantidad de grupos' })).toHaveValue('2')
    await confirmGenerateGroups(dialog)

    for (const groupName of ['Grupo A', 'Grupo B']) {
      const row = page.getByRole('row').filter({ hasText: groupName })
      await expect(row.getByRole('cell').nth(1)).toHaveText('2')
      await expect(row.getByRole('cell').nth(2)).toHaveText('0/1')
    }

    const after = await readAllStates()
    expect(after[DOUBLES].groups).toHaveLength(2)
    expect(after[DOUBLES].competition.status_code).toBe('group_stage_in_progress')
    expect(after[SINGLES].games.filter((game) => game.status === 'finished')).toHaveLength(1)
    expect(after[SINGLES].games.filter((game) => game.status === 'pending')).toHaveLength(1)
    expectOthersUnchanged(before, after, DOUBLES)
    await expectCompetitionStructure(TOURNAMENT, DOUBLES, {
      format: 'groups_knockout',
      groups: 2,
      entries: 4,
      groupGames: 2,
      origins: 0,
      bracketGames: 0,
    })
  })

  await phase('grupo A parcial de dobles', async () => {
    const before = await readAllStates()
    await openCompetition(page, tournamentId, DOUBLES)
    await openDoublesGroup(page, 'Grupo A')
    doublesGroups['Grupo A'] = await playDoublesGroup(page, { split: true })
    groupDraws.push({ group: 'Grupo A', names: doublesGroups['Grupo A'].names })
    await backToCompetition(page, DOUBLES)
    await expectCompetitionStatus(page, 'Fase de grupos en curso')

    const after = await readAllStates()
    const groupAGames = after[DOUBLES].games.filter((game) => game.group_name === 'Grupo A')
    const groupBGames = after[DOUBLES].games.filter((game) => game.group_name === 'Grupo B')
    expect(groupAGames).toHaveLength(1)
    expect(groupAGames[0].status).toBe('finished')
    expect(groupAGames[0].sets_count).toBe(3)
    expect(groupAGames[0].winner).toBe(doublesGroups['Grupo A'].first)
    expect(groupBGames).toHaveLength(1)
    expect(groupBGames[0].status).toBe('pending')
    expect(groupBGames[0].sets_count).toBe(0)
    expect(after[SINGLES].games.filter((game) => game.status === 'finished')).toHaveLength(1)
    expectOthersUnchanged(before, after, DOUBLES)
  })

  await phase('finalizar singles', async () => {
    const before = await readAllStates()
    await openCompetition(page, tournamentId, SINGLES)
    await openSinglesBracket(page)
    await expect(
      bracketArticle(page, singlesPlan.semifinals[0].winner, singlesPlan.semifinals[0].loser),
    ).toContainText(`Ganador: ${singlesPlan.semifinals[0].winner}`)
    await playSinglesMatch(page, singlesPlan.semifinals[1])
    await generateNextRound(page)
    await expect(page.getByText('Partido por tercer puesto', { exact: true })).toBeVisible()
    await playThirdPlace(page, singlesPlan.third)
    await playSinglesMatch(page, singlesPlan.final)

    await expect(podiumCard(page, 'Campeón')).toContainText('Carlos Perez')
    await expect(podiumCard(page, 'Subcampeón')).toContainText(singlesPlan.final.loser)
    await expect(podiumCard(page, '3.º puesto')).toContainText(singlesPlan.third.winner)
    await expect(podiumCard(page, '4.º puesto')).toContainText(singlesPlan.third.loser)

    await backToCompetitionDetail(page, SINGLES)
    await expectCompetitionStatus(page, 'Finalizada')

    const standings = await readFinalStandings(TOURNAMENT, SINGLES)
    expect(standings.tournament_status).toBe('draft')
    expect(standings.standings).toEqual(expectedSinglesClassification(singlesPlan))
    expect(standings.standings.map((row) => row.display_name).sort()).toEqual([...SINGLES_PLAYERS].sort())
    beforeCloseStandings[SINGLES] = standings.standings

    const after = await readAllStates()
    expect(after[SINGLES].competition.status_code).toBe('completed')
    expect(after[SINGLES].standings).toEqual(expectedSinglesClassification(singlesPlan))
    expect(after[DOUBLES].competition.status_code).toBe('group_stage_in_progress')
    expect(after[DOUBLES].games.filter((game) => game.group_name === 'Grupo B')[0].status).toBe('pending')
    expectOthersUnchanged(before, after, SINGLES)
  })

  await phase('cierre bloqueado 2', async () => {
    await goToTournament(page, tournamentId)
    const before = await readAllStates()
    const dialog = await openCloseTournamentDialog(page)
    await expectCloseSummary(dialog, { competitions: 4, completed: 1, unused: 1, pending: 2 })
    await expect(dialog.getByText(DOUBLES)).toBeVisible()
    await expect(dialog.getByText(TEAMS_COMPETITION)).toBeVisible()
    await expect(dialog.getByText(`Campeón: Carlos Perez`)).toBeVisible()

    diagnostics.allowExpectedCloseRejection({ tournamentId, attempt: 2 })
    const responsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return response.request().method() === 'POST' && url.pathname === `/api/v1/tournaments/${tournamentId}/close`
    })
    await dialog.getByRole('checkbox', { name: /modificaciones deportivas/ }).check()
    await dialog.getByRole('button', { name: 'Finalizar torneo' }).click()
    const response = await responsePromise
    expect(response.status()).toBe(422)
    expect(new URL(response.url()).pathname).toBe(`/api/v1/tournaments/${tournamentId}/close`)
    const body = await response.json()
    const message = 'No se puede finalizar el torneo porque la competencia «Dobles S5» no está finalizada.'
    expect(body.errors.tournament[0]).toBe(message)
    await expect(dialog.getByText(message)).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Borrador', { exact: true })).toBeVisible()

    const after = await readAllStates()
    expect(tournamentMetadata(after[SINGLES]).status).toBe('draft')
    expect(tournamentMetadata(after[SINGLES]).closed_at).toBeNull()
    expectUnchanged(before, after, COMPETITIONS)
    expect(after[SINGLES].standings).toEqual(beforeCloseStandings[SINGLES])
  })

  await phase('acreditación y llave de equipos', async () => {
    const before = await readAllStates()
    await openCompetition(page, tournamentId, TEAMS_COMPETITION)
    await openSection(page, /Check-in/)
    const andesCard = teamCheckInCard(page, ACTIVE_TEAMS[0])
    await andesCard.getByRole('button', { name: 'Carlos Perez' }).click()
    await expect(andesCard).toContainText('1 de 4 presentes')

    const partial = await readAllStates()
    expect(memberCheckedIn(partial[TEAMS_COMPETITION], 'Carlos Perez').checked_in).toBe(true)
    expect(memberCheckedIn(partial[SINGLES], 'Carlos Perez').checked_in).toBe(true)
    expect(memberCheckedIn(partial[DOUBLES], 'Carlos Perez').checked_in).toBe(true)
    expect(partial[TEAMS_COMPETITION].members.filter((member) => member.checked_in)).toHaveLength(1)

    await markTeamMembersPresent(andesCard, ACTIVE_TEAMS[0].members.slice(1))
    await expect(andesCard).toContainText('4 de 4 presentes')
    await markTeamMembersPresent(teamCheckInCard(page, ACTIVE_TEAMS[1]), ACTIVE_TEAMS[1].members)
    await expect(page.getByText('4 de 4 presentes', { exact: true })).toHaveCount(2)

    await openSection(page, /Llave eliminatoria/)
    await openBracketGeneration(page, TEAMS_COMPETITION)
    await generateBracket(page)
    await expect(summaryValue(page, 'Tamaño')).toHaveText('2')
    await expect(summaryValue(page, 'Ronda inicial')).toHaveText('Final')
    await expect(page.getByRole('heading', { name: 'Final', exact: true }).first()).toBeVisible()
    await expect(bracketArticle(page, 'Andes', 'Norte')).toHaveCount(1)

    const after = await readAllStates()
    expect(after[TEAMS_COMPETITION].team_ties).toHaveLength(1)
    expect(after[TEAMS_COMPETITION].competition.status_code).toBe('knockout_in_progress')
    expect(after[SINGLES].competition.status_code).toBe('completed')
    expect(after[SINGLES].standings).toEqual(beforeCloseStandings[SINGLES])
    expect(after[DOUBLES].games.filter((game) => game.group_name === 'Grupo A')[0].status).toBe('finished')
    expectOthersUnchanged(before, after, TEAMS_COMPETITION)

    const teamState = await readTeamCompetitionState(TOURNAMENT, TEAMS_COMPETITION)
    expect(teamState.competition.format_name).toBe('Copa 5')
    expect(teamState.competition.final_best_of).toBe(3)
    expect(teamState.entries).toHaveLength(2)
    expect(teamState.team_ties).toHaveLength(1)
    for (const rubber of teamState.team_ties[0].rubbers) {
      expect(rubber.best_of).toBe(3)
      expect(rubber.sets_to_win).toBe(2)
    }
  })

  await phase('primer partido de equipos', async () => {
    const before = await readAllStates()
    await openCompetition(page, tournamentId, TEAMS_COMPETITION)
    await openTeamsFinal(page)
    await playTeamRubber(page, { slot: 1, winner: 'Andes', split: false })
    await expect(page.locator('main header').getByText('En curso', { exact: true })).toBeVisible()
    await expectTieScore(page, 'Andes', 'Norte', 1, 0)
    await expect(rubberCard(page, 1)).toContainText('Finalizado')
    await expect(rubberCard(page, 1)).toContainText(lineupFor('Andes', 1)[0])

    const after = await readAllStates()
    const tie = after[TEAMS_COMPETITION].team_ties[0]
    expect(tie.status).toBe('in_progress')
    expect(tie.winner).toBeNull()
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 1).status).toBe('finished')
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 1).sets_count).toBe(2)
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 1).best_of).toBe(3)
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 1).sets_to_win).toBe(2)
    expect(sortedNames(lineupOf(tie, 'Andes', 1))).toEqual(sortedNames(lineupFor('Andes', 1)))
    expect(sortedNames(lineupOf(tie, 'Norte', 1))).toEqual(sortedNames(lineupFor('Norte', 1)))
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 2).status).toBe('pending')
    expectOthersUnchanged(before, after, TEAMS_COMPETITION)
    expect(after[SINGLES].standings).toEqual(beforeCloseStandings[SINGLES])
  })

  await phase('finalizar dobles', async () => {
    const before = await readAllStates()
    await openCompetition(page, tournamentId, DOUBLES)
    await openDoublesGroup(page, 'Grupo A')
    await expectGroupWinner(page, doublesGroups['Grupo A'].first)
    await expectStanding(page, doublesGroups['Grupo A'].first, {
      position: 1,
      won: 1,
      lost: 0,
      status: 'Clasifica',
    })
    await backToCompetition(page, DOUBLES)

    await openDoublesGroup(page, 'Grupo B')
    doublesGroups['Grupo B'] = await playDoublesGroup(page, { split: false })
    groupDraws.push({ group: 'Grupo B', names: doublesGroups['Grupo B'].names })
    await backToCompetition(page, DOUBLES)
    await expectCompetitionStatus(page, 'Lista para generar llave')

    doublesPlan = planFromGroups(doublesGroups['Grupo A'].names, doublesGroups['Grupo B'].names)
    expect(doublesPlan.final.winner).toBe(DOUBLES_CHAMPION)

    await openBracketGeneration(page, DOUBLES)
    await generateBracket(page)
    await expect(summaryValue(page, 'Tamaño')).toHaveText('2')
    await expect(summaryValue(page, 'Ronda inicial')).toHaveText('Final')
    await playDoublesFinal(page, doublesPlan.final)
    await expect(podiumCard(page, 'Campeón')).toContainText(DOUBLES_CHAMPION)
    await expect(podiumCard(page, 'Subcampeón')).toContainText(doublesPlan.final.loser)

    await backToCompetitionDetail(page, DOUBLES)
    await expectCompetitionStatus(page, 'Finalizada')

    const standings = await readFinalStandings(TOURNAMENT, DOUBLES)
    expect(standings.standings).toEqual(expectedDoublesClassification(doublesPlan))
    expect(standings.standings[0].display_name).toBe(DOUBLES_CHAMPION)
    expect(standings.standings.slice(2)).toEqual(
      [...doublesPlan.eliminated].sort((left, right) => left.localeCompare(right, 'es')).map((display_name) => ({
        display_name,
        position: 3,
        position_range_end: 4,
        source: 'group_stage',
      })),
    )
    beforeCloseStandings[DOUBLES] = standings.standings

    const after = await readAllStates()
    expect(after[DOUBLES].competition.status_code).toBe('completed')
    expect(after[DOUBLES].standings).toEqual(expectedDoublesClassification(doublesPlan))
    expect(after[TEAMS_COMPETITION].team_ties[0].status).toBe('in_progress')
    expect(after[TEAMS_COMPETITION].team_ties[0].rubbers.find((rubber) => rubber.slot_order === 1).status).toBe(
      'finished',
    )
    expect(after[SINGLES].standings).toEqual(beforeCloseStandings[SINGLES])
    expectOthersUnchanged(before, after, DOUBLES)

    console.error(`S5 grupos: ${JSON.stringify(groupDraws)}`)
    await test.info().attach('grupos.json', {
      body: JSON.stringify({ groups: doublesGroups, draws: groupDraws }, null, 2),
      contentType: 'application/json',
    })
  })

  await phase('cierre bloqueado 3', async () => {
    await goToTournament(page, tournamentId)
    const before = await readAllStates()
    const dialog = await openCloseTournamentDialog(page)
    await expectCloseSummary(dialog, { competitions: 4, completed: 2, unused: 1, pending: 1 })
    await expect(dialog.getByText(TEAMS_COMPETITION)).toBeVisible()
    await expect(dialog.getByText(`Campeón: ${DOUBLES_CHAMPION}`)).toBeVisible()

    diagnostics.allowExpectedCloseRejection({ tournamentId, attempt: 3 })
    const responsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return response.request().method() === 'POST' && url.pathname === `/api/v1/tournaments/${tournamentId}/close`
    })
    await dialog.getByRole('checkbox', { name: /modificaciones deportivas/ }).check()
    await dialog.getByRole('button', { name: 'Finalizar torneo' }).click()
    const response = await responsePromise
    expect(response.status()).toBe(422)
    expect(new URL(response.url()).pathname).toBe(`/api/v1/tournaments/${tournamentId}/close`)
    const body = await response.json()
    const message = 'No se puede finalizar el torneo porque la competencia «Equipos S5» no está finalizada.'
    expect(body.errors.tournament[0]).toBe(message)
    await expect(dialog.getByText(message)).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Borrador', { exact: true })).toBeVisible()

    const after = await readAllStates()
    expect(tournamentMetadata(after[SINGLES]).status).toBe('draft')
    expect(tournamentMetadata(after[SINGLES]).closed_at).toBeNull()
    expectUnchanged(before, after, COMPETITIONS)
  })

  await phase('finalizar equipos', async () => {
    const before = await readAllStates()
    await openCompetition(page, tournamentId, TEAMS_COMPETITION)
    await openTeamsFinal(page)
    await expect(page.locator('main header').getByText('En curso', { exact: true })).toBeVisible()
    await expectTieScore(page, 'Andes', 'Norte', 1, 0)
    await expect(rubberCard(page, 1)).toContainText('Finalizado')

    await playTeamRubber(page, { slot: 2, winner: 'Andes', split: true })
    await expectTieScore(page, 'Andes', 'Norte', 2, 0)
    await playTeamRubber(page, { slot: 3, winner: 'Andes', split: false })

    await expect(page.locator('main header').getByText('Finalizado', { exact: true })).toBeVisible()
    await expect(page.getByText('Ganador: Andes')).toBeVisible()
    await expectTieScore(page, 'Andes', 'Norte', 3, 0)

    for (const slot of [4, 5]) {
      const card = rubberCard(page, slot)
      await expect(card).toContainText('No necesario')
      await expect(card.getByRole('button', { name: 'Cargar resultado' })).toHaveCount(0)
    }

    await page.getByRole('button', { name: 'Volver a la llave' }).click()
    await expect(bracketArticle(page, 'Andes', 'Norte')).toContainText('Ganador: Andes')
    await expect(podiumCard(page, 'Campeón')).toContainText(TEAMS_CHAMPION)

    await backToCompetitionDetail(page, TEAMS_COMPETITION)
    await expectCompetitionStatus(page, 'Finalizada')

    const standings = await readFinalStandings(TOURNAMENT, TEAMS_COMPETITION)
    const teamsPlan = {
      final: { winner: 'Andes', loser: 'Norte' },
      eliminated: [],
    }
    expect(standings.standings).toEqual(expectedTeamsClassification(teamsPlan))
    beforeCloseStandings[TEAMS_COMPETITION] = standings.standings

    const after = await readAllStates()
    const tie = after[TEAMS_COMPETITION].team_ties[0]
    expect(after[TEAMS_COMPETITION].competition.status_code).toBe('completed')
    expect(tie.status).toBe('finished')
    expect(tie.winner).toBe('Andes')
    expect(tie.score.entry1 + tie.score.entry2).toBe(3)
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 1).sets_count).toBe(2)
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 2).sets_count).toBe(3)
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 3).sets_count).toBe(2)
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 1).best_of).toBe(3)
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 1).sets_to_win).toBe(2)
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 2).best_of).toBe(3)
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 2).sets_to_win).toBe(2)
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 3).best_of).toBe(3)
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 3).sets_to_win).toBe(2)
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 4).status).toBe('not_needed')
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 4).sets).toEqual([])
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 5).status).toBe('not_needed')
    expect(tie.rubbers.find((rubber) => rubber.slot_order === 5).sets).toEqual([])

    for (const slot of [1, 2, 3]) {
      expect(tie.rubbers.find((rubber) => rubber.slot_order === slot).modality).toBe(SLOT_MODALITIES[slot])
      expect(sortedNames(lineupOf(tie, 'Andes', slot))).toEqual(sortedNames(lineupFor('Andes', slot)))
      expect(sortedNames(lineupOf(tie, 'Norte', slot))).toEqual(sortedNames(lineupFor('Norte', slot)))
    }

    expect(after[SINGLES].standings).toEqual(beforeCloseStandings[SINGLES])
    expect(after[DOUBLES].standings).toEqual(beforeCloseStandings[DOUBLES])
    expectOthersUnchanged(before, after, TEAMS_COMPETITION)
    expectEmptyCompetition(after[EMPTY])

    const teamState = await readTeamCompetitionState(TOURNAMENT, TEAMS_COMPETITION)
    expect(teamState.team_ties[0].winner).toBe('Andes')
    expect(teamState.team_ties[0].rubbers.filter((rubber) => rubber.status === 'finished')).toHaveLength(3)
    expect(teamState.team_ties[0].rubbers.filter((rubber) => rubber.status === 'not_needed')).toHaveLength(2)
  })

  await phase('cierre', async () => {
    await goToTournament(page, tournamentId)
    await expectRowStatus(page, tournamentId, SINGLES, 'Finalizada')
    await expectRowStatus(page, tournamentId, DOUBLES, 'Finalizada')
    await expectRowStatus(page, tournamentId, TEAMS_COMPETITION, 'Finalizada')
    await expect(competitionRow(page, EMPTY)).toContainText('Sin grupos')
    await expect(competitionRow(page, EMPTY)).toContainText('Sin actividad')

    const before = await readAllStates()
    const dialog = await openCloseTournamentDialog(page)
    await expectCloseSummary(dialog, { competitions: 4, completed: 3, unused: 1, pending: 0 })
    await expect(dialog.getByText('Competencias pendientes')).toHaveCount(0)
    await expect(dialog.getByText('Campeón: Carlos Perez', { exact: true })).toBeVisible()
    await expect(dialog.getByText(`Campeón: ${DOUBLES_CHAMPION}`)).toBeVisible()
    await expect(dialog.getByText('Campeón: Andes')).toBeVisible()
    await expect(dialog.getByText(`Subcampeón: ${singlesPlan.final.loser}`)).toBeVisible()
    await expect(dialog.getByText(`Subcampeón: ${doublesPlan.final.loser}`)).toBeVisible()
    await expect(dialog.getByText('Subcampeón: Norte')).toBeVisible()
    await expect(dialog.getByText(`3.º puesto: ${singlesPlan.third.winner}`)).toBeVisible()

    await confirmCloseTournament(dialog)
    await expectTournamentClosed(page)

    const results = page.locator('article')
    await expect(results.filter({ hasText: SINGLES })).toContainText('Campeón: Carlos Perez')
    await expect(results.filter({ hasText: DOUBLES })).toContainText(`Campeón: ${DOUBLES_CHAMPION}`)
    await expect(results.filter({ hasText: TEAMS_COMPETITION })).toContainText('Campeón: Andes')
    await expect(results.filter({ hasText: EMPTY })).toHaveCount(0)

    const after = await readAllStates()
    expect(tournamentMetadata(after[SINGLES]).status).toBe('finished')
    expect(tournamentMetadata(after[SINGLES]).closed_at).not.toBeNull()

    for (const name of [SINGLES, DOUBLES, TEAMS_COMPETITION]) {
      const standings = await readFinalStandings(TOURNAMENT, name)
      expect(standings.tournament_status).toBe('finished')
      expect(standings.standings).toEqual(beforeCloseStandings[name])
      expect(after[name].standings).toEqual(before[name].standings)
      expect(after[name].entries).toEqual(before[name].entries)
      expect(after[name].members).toEqual(before[name].members)
      expect(after[name].groups).toEqual(before[name].groups)
      expect(after[name].games).toEqual(before[name].games)
      expect(after[name].origins).toEqual(before[name].origins)
      expect(after[name].team_ties).toEqual(before[name].team_ties)
    }

    expectEmptyCompetition(after[EMPTY])
    expect(after[EMPTY].competition.status_code).toBe('no_groups')
    expect(after[EMPTY].competition.status_label).toBe('Sin grupos')

    const catalog = await listTournaments()
    expect(catalog.names).toContain(TOURNAMENT)
    expect(catalog.names).not.toContain('S1 Singles')
    expect(catalog.names).not.toContain('S2 Singles')
    expect(catalog.names).not.toContain('S3 Dobles')
    expect(catalog.names).not.toContain('S4 Equipos')
  })

  await phase('persistencia', async () => {
    await openCompetition(page, tournamentId, SINGLES)
    await expectCompetitionStatus(page, 'Finalizada')
    await expect(page.getByRole('button', { name: 'Editar competencia' })).toHaveCount(0)
    await expect(page.locator('article').filter({ hasText: '🏆 Campeón' })).toContainText('Carlos Perez')
    postCloseActions.push(...(await collectWriteActions(page, 'detalle singles')))

    await openCompetition(page, tournamentId, DOUBLES)
    await expectCompetitionStatus(page, 'Finalizada')
    await expect(page.getByRole('button', { name: 'Editar competencia' })).toHaveCount(0)
    await expect(page.locator('article').filter({ hasText: '🏆 Campeón' })).toContainText(DOUBLES_CHAMPION)
    postCloseActions.push(...(await collectWriteActions(page, 'detalle dobles')))
    await openSection(page, /Fase de grupos/)
    await openDoublesGroup(page, 'Grupo A')
    await expectGroupWinner(page, doublesGroups['Grupo A'].first)
    postCloseActions.push(...(await collectWriteActions(page, 'grupo A dobles')))

    await openCompetition(page, tournamentId, TEAMS_COMPETITION)
    await expectCompetitionStatus(page, 'Finalizada')
    await expect(page.getByRole('button', { name: 'Editar competencia' })).toHaveCount(0)
    await expect(page.locator('article').filter({ hasText: '🏆 Campeón' })).toContainText('Andes')
    postCloseActions.push(...(await collectWriteActions(page, 'detalle equipos')))
    await openTeamsFinal(page)
    await expect(page.getByText('Ganador: Andes')).toBeVisible()
    await expectTieScore(page, 'Andes', 'Norte', 3, 0)
    postCloseActions.push(...(await collectWriteActions(page, 'final de equipos')))

    await openCompetition(page, tournamentId, EMPTY)
    await expectCompetitionStatus(page, 'Sin grupos')
    await expect(page.getByRole('button', { name: 'Editar competencia' })).toHaveCount(0)
    await expect(page.getByText('No hay partidos generados')).toBeVisible()
    postCloseActions.push(...(await collectWriteActions(page, 'detalle sin actividad')))

    await goToTournament(page, tournamentId)
    await expect(page.getByRole('button', { name: 'Editar competencia' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Editar', exact: true })).toHaveCount(0)
    postCloseActions.push(...(await collectWriteActions(page, 'detalle del torneo')))
    await expect(competitionRow(page, EMPTY)).toContainText('Sin actividad')
    await expect(competitionRow(page, EMPTY)).toContainText('Sin grupos')

    const uniqueActions = [...new Set(postCloseActions)]
    console.error(`S5 acciones visibles tras el cierre: ${JSON.stringify(uniqueActions)}`)
    await test.info().attach('acciones-tras-cierre.json', {
      body: JSON.stringify({ write_actions: uniqueActions }, null, 2),
      contentType: 'application/json',
    })

    const persisted = await readAllStates()
    expectEmptyCompetition(persisted[EMPTY])
    expect(persisted[EMPTY].competition.status_code).toBe('no_groups')
    expect(persisted[SINGLES].standings).toEqual(beforeCloseStandings[SINGLES])
    expect(persisted[DOUBLES].standings).toEqual(beforeCloseStandings[DOUBLES])
    expect(persisted[TEAMS_COMPETITION].standings).toEqual(beforeCloseStandings[TEAMS_COMPETITION])
  })

  await finish()

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  expect(diagnostics.expectedCloseRejections).toEqual([
    {
      attempt: 1,
      method: 'POST',
      status: 422,
      path: `/api/v1/tournaments/${tournamentId}/close`,
      tournamentId,
    },
    {
      attempt: 2,
      method: 'POST',
      status: 422,
      path: `/api/v1/tournaments/${tournamentId}/close`,
      tournamentId,
    },
    {
      attempt: 3,
      method: 'POST',
      status: 422,
      path: `/api/v1/tournaments/${tournamentId}/close`,
      tournamentId,
    },
  ])
  diagnostics.expectClean()
})
