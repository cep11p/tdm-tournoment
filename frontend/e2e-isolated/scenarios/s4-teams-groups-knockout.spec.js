import { loginAs } from '../../e2e/support/auth.js'
import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { readCompetitionStructure } from '../support/competitionStructure.js'
import { organizerCredentials } from '../support/env.js'
import { readFinalStandings } from '../support/finalStandings.js'
import { expect, test } from '../support/fixture.js'
import {
  fillSets,
  SPLIT_DECIDER,
  SPLIT_OPENING,
  STRAIGHT_SETS,
} from '../support/recordSet.js'
import { listTournaments } from '../support/reset.js'
import { readTeamCompetitionState, sportingState } from '../support/teamCompetitionState.js'
import {
  CHAMPION,
  expectedClassification,
  expectedOrigins,
  lineupFor,
  PLAYERS,
  playerOptionLabel,
  planFromGroups,
  rankGroup,
  SLOT_MODALITIES,
  TEAM_NAMES,
  TEAMS,
  teamByName,
} from '../support/teamRoster.js'

const TOURNAMENT = 'S4 Equipos'
const COMPETITION = 'Equipos S4'
const LOCATION = 'Sede E2E'

function executionDate() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function summaryValue(page, label) {
  return page
    .locator('dt')
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator('xpath=following-sibling::dd[1]')
}

function resultDialog(page) {
  return page.getByRole('dialog', { name: 'Cargar resultado' })
}

async function openSection(page, name) {
  const toggle = page.getByRole('button', { name })
  const expanded = await toggle.getAttribute('aria-expanded')

  if (expanded !== 'true') {
    await toggle.click()
  }
}

function modalityLabel(slot) {
  return SLOT_MODALITIES[slot] === 'doubles' ? 'Dobles' : 'Individual'
}

function rubberCard(page, slot) {
  return page.locator('article').filter({ hasText: `${slot}. ${modalityLabel(slot)}` })
}

function lineupEditor(page) {
  return page.locator('h3').filter({ hasText: 'Plantel' }).locator('xpath=..')
}

function sortedNames(names) {
  return [...names].sort((left, right) => left.localeCompare(right, 'es', { sensitivity: 'base' }))
}

async function registerTeam(page, team, { checkDuplicateSelection = false } = {}) {
  await page.getByRole('button', { name: 'Registrar equipo' }).click()
  const dialog = page.getByRole('dialog', { name: 'Registrar equipo' })
  await expect(dialog.getByRole('button', { name: 'Confirmar equipo' })).toBeDisabled()
  await dialog.getByLabel('Nombre del equipo').fill(team.name)

  await dialog.getByLabel('Jugador 1').selectOption({ label: playerOptionLabel(team.members[0]) })

  if (checkDuplicateSelection) {
    const second = dialog.getByLabel('Jugador 2')
    await expect(second.locator('option', { hasText: playerOptionLabel(team.members[0]) })).toHaveCount(0)
  }

  for (const [index, member] of team.members.entries()) {
    if (index === 0) {
      continue
    }

    await dialog.getByLabel(`Jugador ${index + 1}`).selectOption({ label: playerOptionLabel(member) })
  }

  await expect(dialog.getByRole('button', { name: 'Confirmar equipo' })).toBeEnabled()
  await dialog.getByRole('button', { name: 'Confirmar equipo' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText(`Equipo "${team.name}" registrado correctamente.`)).toBeVisible()
}

async function expectRegisteredPlayersBlocked(page) {
  await page.getByRole('button', { name: 'Registrar equipo' }).click()
  const dialog = page.getByRole('dialog', { name: 'Registrar equipo' })
  await expect(dialog.getByLabel('Jugador 1')).toBeVisible()

  for (const member of TEAMS[0].members) {
    await expect(
      dialog.getByLabel('Jugador 1').locator('option', { hasText: playerOptionLabel(member) }),
    ).toHaveCount(0)
  }

  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog).toBeHidden()
}

function teamCard(page, team) {
  return page.locator('article').filter({ hasText: team.name })
}

function checkInCard(page, team) {
  return page.getByRole('listitem').filter({ hasText: team.name })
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

async function expectStanding(page, name, { position, won, lost, status }) {
  const row = page.getByRole('row').filter({ hasText: name })
  const cells = row.getByRole('cell')

  await expect(cells.nth(0)).toHaveText(`${position}°`)
  await expect(cells.nth(3)).toHaveText(String(won))
  await expect(cells.nth(4)).toHaveText(String(lost))
  await expect(cells.nth(5)).toContainText(status)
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

async function fillLineup(page, slot, { observeDuplicate = false } = {}) {
  const editor = lineupEditor(page)
  await expect(editor).toBeVisible()
  await expect(editor.locator('h3')).toContainText(`Plantel · ${modalityLabel(slot)}`)
  let duplicateAllowed = null

  if (observeDuplicate && slot === 3) {
    const firstSide = editor.locator('select')
    const firstLabel = await firstSide.nth(0).locator('option').nth(1).innerText()
    await firstSide.nth(0).selectOption({ label: firstLabel })
    await firstSide.nth(1).selectOption({ label: firstLabel })
    duplicateAllowed = (await firstSide.nth(0).inputValue()) === (await firstSide.nth(1).inputValue())
  }

  for (const teamName of TEAM_NAMES) {
    const heading = editor.locator('p').filter({ hasText: new RegExp(`^${escapeRegExp(teamName)}$`) })

    if ((await heading.count()) === 0) {
      continue
    }

    const names = lineupFor(teamName, slot)
    const selects = heading.locator('xpath=following-sibling::div[1]//select')
    await expect(selects).toHaveCount(names.length)

    for (const [index, name] of names.entries()) {
      await selects.nth(index).selectOption({ label: name })
    }
  }

  await editor.getByRole('button', { name: 'Guardar plantel' }).click()
  await expect(editor).toBeHidden()

  return duplicateAllowed
}

async function playRubber(page, { slot, winner, split }) {
  const card = rubberCard(page, slot)
  await expect(card).toContainText(`${slot}. ${modalityLabel(slot)}`)
  await card.getByRole('button', { name: 'Definir integrantes' }).click()
  const duplicateAllowed = await fillLineup(page, slot, { observeDuplicate: slot === 3 })

  for (const name of [...lineupFor(winner, slot)]) {
    await expect(card).toContainText(name)
  }

  await expect(card.getByRole('button', { name: 'Cargar resultado' })).toBeVisible()
  await card.getByRole('button', { name: 'Cargar resultado' }).click()

  const dialog = resultDialog(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()

  if (split) {
    await fillSets(dialog, SPLIT_OPENING.map((set) => ({ ...set, winner })))
    await dialog.getByRole('button', { name: 'Guardar resultado' }).click()
    await expect(dialog).toBeHidden()
    await expect(card).toContainText('En juego')
    await card.getByRole('button', { name: 'Cargar resultado' }).click()
    await expect(dialog).toBeVisible()
    await fillSets(dialog, SPLIT_DECIDER.map((set) => ({ ...set, winner })), { fromSet: 3 })
    await dialog.getByRole('button', { name: 'Guardar resultado' }).click()
  } else {
    await fillSets(dialog, STRAIGHT_SETS.map((set) => ({ ...set, winner })))
    await dialog.getByRole('button', { name: 'Guardar resultado' }).click()
  }

  await expect(dialog).toBeHidden()
  await expect(card).toContainText('Finalizado')

  return duplicateAllowed
}

async function openGroupTie(page) {
  const link = page.getByRole('link', { name: 'Ver enfrentamiento' })

  if (!(await link.isVisible())) {
    await page.locator('details').filter({ hasText: 'Ronda 1' }).locator('summary').click()
  }

  await expect(link).toBeVisible()
  await link.click()
  await expect(page.getByText('Copa 5 · primero en llegar a 3')).toBeVisible()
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

  const script =
    mode === 'sweep'
      ? [
          { slot: 1, winner, split: false },
          { slot: 2, winner, split: true },
          { slot: 3, winner, split: false },
        ]
      : [
          { slot: 1, winner, split: false },
          { slot: 2, winner: loser, split: false },
          { slot: 3, winner, split: false },
          { slot: 4, winner: loser, split: true },
          { slot: 5, winner, split: false },
        ]

  let duplicateAllowed = null

  for (const [index, rubber] of script.entries()) {
    const observed = await playRubber(page, rubber)

    if (observed !== null) {
      duplicateAllowed = observed
    }

    if (index === 0) {
      await expect(page.locator('main header').getByText('En curso', { exact: true })).toBeVisible()
      await expect(page.getByText(`Ganador: ${winner}`)).toHaveCount(0)
      await expectTieScore(page, winner, loser, 1, 0)
    }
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

function bracketArticle(page, left, right) {
  return page.locator('article').filter({ hasText: left }).filter({ hasText: right })
}

async function expectOrigins(scope, origins) {
  for (const [name, origin] of Object.entries(origins)) {
    await expect(scope).toContainText(name)
    await expect(scope).toContainText(origin)
  }
}

async function playFinal(page, match) {
  const article = bracketArticle(page, match.winner, match.loser)
  await expect(article).toHaveCount(1)
  await expectOrigins(article, match.origins)
  await article.locator('details summary').click()
  await article.getByRole('link', { name: 'Ver enfrentamiento' }).click()
  await expect(page.getByText('Copa 5 · primero en llegar a 3')).toBeVisible()

  const script = [
    { slot: 1, winner: match.winner, split: false },
    { slot: 2, winner: match.winner, split: false },
    { slot: 3, winner: match.loser, split: false },
    { slot: 4, winner: match.winner, split: false },
  ]

  for (const [index, rubber] of script.entries()) {
    await playRubber(page, rubber)

    if (index === 0) {
      await expect(page.locator('main header').getByText('En curso', { exact: true })).toBeVisible()
      await expect(page.getByText(`Ganador: ${match.winner}`)).toHaveCount(0)
      await expectTieScore(page, match.winner, match.loser, 1, 0)
    }

    if (index === 2) {
      await expect(page.locator('main header').getByText('En curso', { exact: true })).toBeVisible()
      await expect(page.getByText(`Ganador: ${match.winner}`)).toHaveCount(0)
      await expectTieScore(page, match.winner, match.loser, 2, 1)
    }
  }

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

function podiumCard(page, title) {
  return page.getByText(title, { exact: true }).locator('xpath=ancestor::article[1]')
}

function expectClassification(rows, plan) {
  expect(rows).toHaveLength(4)
  expect(rows).toEqual(expectedClassification(plan))
  expect(rows.every((row) => TEAM_NAMES.includes(row.display_name))).toBe(true)
  expect(rows.some((row) => PLAYERS.includes(row.display_name))).toBe(false)
}

async function expectStructure(expected) {
  const structure = await readCompetitionStructure(TOURNAMENT, COMPETITION)

  expect(structure.format).toBe('groups_knockout')
  expect(structure.groups_count).toBe(expected.groups)
  expect(structure.group_entries_count).toBe(expected.entries)
  expect(structure.group_games_count).toBe(0)
  expect(structure.origins_count).toBe(expected.origins)
  expect(structure.bracket_games_count).toBe(0)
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
  const timings = []
  const started = Date.now()
  const date = executionDate()
  let plan = null
  let beforeClose = null
  let beforeCloseState = null
  let duplicateDoublesAllowed = null
  const postCloseActions = []

  async function phase(title, body) {
    const phaseStarted = Date.now()
    await test.step(title, body)
    const seconds = ((Date.now() - phaseStarted) / 1000).toFixed(1)
    timings.push(`${title}: ${seconds}s`)
    console.error(`S4 fase ${title}: ${seconds}s`)
  }

  await phase('sesión', async () => {
    const profile = await loginAs(page, organizerCredentials())
    expect(profile?.capabilities?.table_allocation_enabled).toBe(false)
    await page.getByRole('navigation').getByRole('link', { name: 'Torneos', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()
  })

  await phase('torneo', async () => {
    await page.getByRole('button', { name: 'Nuevo torneo' }).click()
    const dialog = page.getByRole('dialog', { name: 'Nuevo torneo' })
    await dialog.locator('#tournament-name').fill(TOURNAMENT)
    await dialog.locator('#tournament-location').fill(LOCATION)
    await dialog.locator('#tournament-start-date').fill(date)
    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click()

    const row = page.getByRole('row').filter({ hasText: TOURNAMENT })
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

    await row.getByRole('link', { name: 'Ver detalle del torneo' }).click()
    await expect(page.getByRole('heading', { name: TOURNAMENT, exact: true })).toBeVisible()
  })

  await phase('competencia', async () => {
    await page.getByRole('button', { name: 'Nueva competencia' }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Nueva competencia' })
    await dialog.locator('#competition-name').fill(COMPETITION)
    await expect(dialog.locator('#competition-category option', { hasText: 'Libre' })).toHaveCount(1)
    await dialog.locator('#competition-category').selectOption({ label: 'Libre' })
    await dialog.locator('#competition-type').selectOption('team')
    await expect(dialog.locator('#competition-team-size')).toHaveValue('4')
    await expect(dialog.locator('#competition-team-tie-format option', { hasText: 'Copa 5' })).toHaveCount(1)
    const formatValue = await dialog
      .locator('#competition-team-tie-format option', { hasText: 'Copa 5' })
      .getAttribute('value')
    await dialog.locator('#competition-team-tie-format').selectOption(formatValue)
    await expect(dialog.locator('#competition-team-tie-format')).toHaveValue(formatValue)
    await dialog.locator('#competition-format').selectOption('groups_knockout')
    await dialog.locator('#competition-points-per-set').fill('11')
    await dialog.locator('#competition-qualified-per-group').fill('1')
    await dialog.getByRole('radio', { name: /Sin tercer puesto/ }).check()

    for (const id of [
      'competition-group-stage-best-of',
      'competition-knockout-stage-best-of',
      'competition-semifinal-best-of',
      'competition-final-best-of',
    ]) {
      await dialog.locator(`#${id}`).selectOption('3')
      await expect(dialog.locator(`#${id}`)).toHaveValue('3')
    }

    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click()
    await expect(dialog).toBeHidden()

    const row = page.getByRole('row').filter({ hasText: COMPETITION })
    await expect(row).toContainText('Sin grupos')
    await expect(row).toContainText('Equipos')
    await row.getByRole('link', { name: 'Ver detalle de la competencia' }).click()
    await expect(page.getByRole('heading', { name: COMPETITION, exact: true })).toBeVisible()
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
    await page.getByRole('navigation', { name: 'breadcrumb' }).getByRole('link', { name: COMPETITION }).click()
    await expect(page.getByRole('heading', { name: COMPETITION, exact: true })).toBeVisible()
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

    for (const member of andes.members.slice(1)) {
      await andesCard.getByRole('button', { name: member }).click()
    }

    await expect(andesCard).toContainText('4 de 4 presentes')

    for (const team of TEAMS.slice(1)) {
      const card = checkInCard(page, team)
      await expect(card).toContainText('0 de 4 presentes')

      for (const member of team.members) {
        await card.getByRole('button', { name: member }).click()
      }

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
    await openSection(page, /Fase de grupos/)
    await page.getByRole('button', { name: 'Generar grupos', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Generar grupos aleatorios' })
    await expect(dialog.getByRole('spinbutton', { name: 'Cantidad de grupos' })).toHaveValue('2')
    await expect(dialog.getByText('4 jugadores · 2 grupos')).toBeVisible()
    await expect(dialog.getByText('Distribución estimada: 2 y 2 jugadores')).toBeVisible()
    await dialog.getByRole('button', { name: 'Confirmar generación' }).click()
    await expect(dialog).toBeHidden()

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

      await page
        .getByRole('navigation', { name: 'breadcrumb' })
        .getByRole('link', { name: COMPETITION })
        .click()
      await expect(page.getByRole('heading', { name: COMPETITION, exact: true })).toBeVisible()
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
    await page.getByRole('link', { name: 'Generar llave', exact: true }).click()
    await expect(page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${COMPETITION}`) })).toBeVisible()
    await page.getByRole('button', { name: 'Generar llave eliminatoria' }).click()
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
    await page.getByRole('link', { name: 'Volver al detalle de la competencia' }).click()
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
    await page.getByRole('link', { name: 'Volver al torneo' }).click()
    await expect(page.getByRole('heading', { name: TOURNAMENT, exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Finalizar torneo' }).click()

    const dialog = page.getByRole('dialog', { name: 'Finalizar torneo' })
    await expect(dialog.getByText(`Campeón: ${plan.final.winner}`)).toBeVisible()
    await expect(dialog.getByText(`Subcampeón: ${plan.final.loser}`)).toBeVisible()
    await expect(dialog.getByText(/3\.º puesto:/)).toHaveCount(0)
    await dialog.getByRole('checkbox', { name: /modificaciones deportivas/ }).check()
    await dialog.getByRole('button', { name: 'Finalizar torneo' }).click()
    await expect(dialog).toBeHidden()

    await expect(page.getByText('Finalizado', { exact: true })).toBeVisible()
    await expect(page.getByText(/Cerrado el/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Finalizar torneo' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Nueva competencia' })).toHaveCount(0)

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
    await page
      .getByRole('row')
      .filter({ hasText: COMPETITION })
      .getByRole('link', { name: 'Ver detalle de la competencia' })
      .click()
    await expect(page.getByRole('heading', { name: COMPETITION, exact: true })).toBeVisible()
    await expect(page.getByText('Finalizada', { exact: true })).toBeVisible()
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
    await page.getByRole('link', { name: 'Volver al detalle de la competencia' }).click()
    await expect(page.getByRole('heading', { name: COMPETITION, exact: true })).toBeVisible()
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

  const total = ((Date.now() - started) / 1000).toFixed(1)
  timings.push(`total: ${total}s`)
  console.error(`S4 total: ${total}s`)
  await test.info().attach('tiempos.txt', {
    body: timings.join('\n'),
    contentType: 'text/plain',
  })

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})

async function expectTeamStandingsAfterReturn(page) {
  await page.getByRole('button', { name: 'Volver al grupo' }).click()
  await expect(page.getByRole('heading', { name: /Grupo A/ })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Equipo' })).toBeVisible()
}
