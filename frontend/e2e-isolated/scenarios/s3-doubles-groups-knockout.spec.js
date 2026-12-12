import { loginAs } from '../../e2e/support/auth.js'
import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { readCompetitionStructure } from '../support/competitionStructure.js'
import {
  betterPairByName,
  CHAMPION,
  expectedClassification,
  PAIR_NAMES,
  PAIRS,
  pairByName,
  pairDisplayName,
  pairMembersLabel,
  planFromGroups,
  PLAYERS,
  rankGroup,
} from '../support/doublesPairs.js'
import { organizerCredentials } from '../support/env.js'
import { readFinalStandings } from '../support/finalStandings.js'
import { expect, test } from '../support/fixture.js'
import {
  fillSets,
  lockedOpeningTally,
  SPLIT_DECIDER,
  SPLIT_OPENING,
  STRAIGHT_SETS,
} from '../support/recordSet.js'
import { listTournaments } from '../support/reset.js'

const TOURNAMENT = 'S3 Dobles'
const COMPETITION = 'Dobles S3'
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

async function matchupLabel(dialog) {
  return (await dialog.getByText(/ vs /).first().innerText()).trim()
}

async function openSection(page, name) {
  const toggle = page.getByRole('button', { name })
  const expanded = await toggle.getAttribute('aria-expanded')

  if (expanded !== 'true') {
    await toggle.click()
  }
}

function playerResult(dialog, playerName) {
  return dialog.locator('li').filter({ hasText: playerName })
}

async function searchPlayer(dialog, playerName) {
  await dialog.getByLabel('Buscar jugador').fill(playerName.split(' ').at(-1))
  await dialog.getByRole('button', { name: 'Buscar', exact: true }).click()
  await expect(playerResult(dialog, playerName)).toBeVisible()
}

async function selectPlayer(dialog, playerName) {
  await searchPlayer(dialog, playerName)
  const row = playerResult(dialog, playerName)
  await expect(row).toContainText('Sin categoría')
  await row.getByRole('button', { name: 'Seleccionar' }).click()
}

async function registerPair(page, pair, { checkDuplicateSelection = false } = {}) {
  await page.getByRole('button', { name: 'Registrar pareja' }).click()
  const dialog = page.getByRole('dialog', { name: 'Registrar pareja' })
  await expect(dialog.getByRole('button', { name: 'Confirmar pareja' })).toBeDisabled()

  await selectPlayer(dialog, pair.members[0])
  await expect(dialog.getByRole('button', { name: 'Confirmar pareja' })).toBeDisabled()

  if (checkDuplicateSelection) {
    await searchPlayer(dialog, pair.members[0])
    await expect(playerResult(dialog, pair.members[0])).toContainText('Ya elegido')
    await expect(
      playerResult(dialog, pair.members[0]).getByRole('button', { name: 'Seleccionar' }),
    ).toHaveCount(0)
  }

  await selectPlayer(dialog, pair.members[1])
  await expect(dialog.getByText(pair.members[0]).first()).toBeVisible()
  await expect(dialog.getByText(pair.members[1]).first()).toBeVisible()
  await dialog.getByRole('button', { name: 'Confirmar pareja' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText(`Pareja "${pairDisplayName(pair)}" registrada correctamente.`)).toBeVisible()
}

async function expectRegisteredPlayersBlocked(page) {
  await page.getByRole('button', { name: 'Registrar pareja' }).click()
  const dialog = page.getByRole('dialog', { name: 'Registrar pareja' })

  for (const player of PAIRS[0].members) {
    await searchPlayer(dialog, player)
    const row = playerResult(dialog, player)
    await expect(row).toContainText('Ya inscripto')
    await expect(row.getByRole('button', { name: 'Seleccionar' })).toHaveCount(0)
  }

  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog).toBeHidden()
}

function checkInCard(page, pair) {
  return page.getByRole('listitem').filter({ hasText: pairDisplayName(pair) })
}

function checkInCards(page) {
  return page.getByRole('listitem').filter({ has: page.getByRole('button', { name: /./ }) }).filter({ hasText: ' / ' })
}

async function expectPairMembers(scope, name) {
  const pair = pairByName(name)
  await expect(scope).toContainText(pairDisplayName(pair))
  await expect(scope).toContainText(pairMembersLabel(pair))
}

async function readGroupNames(page) {
  const names = []

  for (const name of PAIR_NAMES) {
    if ((await page.getByRole('cell', { name: new RegExp(escapeRegExp(name)) }).count()) > 0) {
      names.push(name)
    }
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

async function expectPairStandings(page, ranked) {
  await expect(page.getByRole('row').filter({ hasText: ' / ' })).toHaveCount(2)

  for (const player of PLAYERS) {
    await expect(page.getByRole('cell', { name: player, exact: true })).toHaveCount(0)
  }

  await expectStanding(page, ranked.first, { position: 1, won: 1, lost: 0, status: 'Clasifica' })
  await expectStanding(page, ranked.second, { position: 2, won: 0, lost: 1, status: 'Eliminado' })
}

async function playGroup(page, { split }) {
  await expect(page.getByRole('columnheader', { name: 'Participante' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Generar todos contra todos' })).toHaveCount(0)
  await expect(page.getByText('Mesa del grupo')).toHaveCount(0)

  const names = await readGroupNames(page)
  expect(names).toHaveLength(2)
  const ranked = rankGroup(names)

  await page.locator('details[open]').getByRole('button', { name: 'Cargar resultado' }).first().click()

  const dialog = resultDialog(page)
  await expect(dialog).toBeVisible()
  const label = await matchupLabel(dialog)
  const [left, right] = label.split(' vs ').map((name) => name.trim())
  expect([left, right].sort()).toEqual([...names].sort())
  expect(PAIR_NAMES).toContain(left)
  expect(PAIR_NAMES).toContain(right)

  const winner = betterPairByName(left, right)
  expect(winner).toBe(ranked.first)
  await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()

  if (split) {
    await fillSets(dialog, SPLIT_OPENING.map((set) => ({ ...set, winner })))
    await dialog.getByRole('button', { name: 'Guardar resultado' }).click()
    await expect(dialog.getByText(label, { exact: true })).toBeVisible()
    await expect(dialog.getByText('Este partido ya tiene resultado')).toHaveCount(0)
    await expect(dialog.locator('[data-score-input]').nth(0)).toBeDisabled()
    await expect(dialog.locator('[data-score-input]').nth(4)).toBeEnabled()

    const tally = await lockedOpeningTally(dialog)
    expect(tally.leftSets).toBe(1)
    expect(tally.rightSets).toBe(1)

    await fillSets(dialog, SPLIT_DECIDER.map((set) => ({ ...set, winner })), { fromSet: 3 })
    await dialog.getByRole('button', { name: 'Guardar resultado' }).click()
  } else {
    await fillSets(dialog, STRAIGHT_SETS.map((set) => ({ ...set, winner })))
    await dialog.getByRole('button', { name: 'Guardar resultado' }).click()
  }

  await expect(dialog.getByText('Resultado registrado correctamente.')).toBeVisible()
  await expect(dialog.getByText('Este partido ya tiene resultado')).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog).toBeHidden()

  await expect(page.getByText('Todos los partidos finalizados')).toBeVisible()
  await expect(page.getByText('Desempate')).toHaveCount(0)
  await expect(page.getByText(`Ganador: ${ranked.first}`)).toBeVisible()
  await expectPairStandings(page, ranked)

  if (split) {
    await expect(page.getByText(/Detalle: (?:11-5, 5-11, 11-5|5-11, 11-5, 5-11)/)).toHaveCount(1)
  } else {
    await expect(page.getByText(/Detalle: (?:11-5, 11-5|5-11, 5-11)/)).toHaveCount(1)
  }

  return { ...ranked, names }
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
  await expectPairMembers(article, match.winner)
  await expectPairMembers(article, match.loser)
  await article.locator('..').getByRole('button', { name: 'Cargar resultado' }).click()

  const dialog = resultDialog(page)
  await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()
  await fillSets(
    dialog,
    STRAIGHT_SETS.map((set) => ({ ...set, winner: match.winner })),
  )
  await dialog.getByRole('button', { name: 'Guardar resultado' }).click()
  await expect(dialog).toBeHidden()
  await expect(article).toContainText(`Ganador: ${match.winner}`)
  await expectOrigins(article, match.origins)
  await expectPairMembers(article, match.winner)
  await expectPairMembers(article, match.loser)
}

function podiumCard(page, title) {
  return page.getByText(title, { exact: true }).locator('xpath=ancestor::article[1]')
}

function expectClassification(rows, plan) {
  expect(rows).toHaveLength(4)
  expect(rows).toEqual(expectedClassification(plan))
  expect(rows.every((row) => PAIR_NAMES.includes(row.display_name))).toBe(true)
  expect(rows.some((row) => PLAYERS.includes(row.display_name))).toBe(false)
}

async function expectStructure(expected) {
  const structure = await readCompetitionStructure(TOURNAMENT, COMPETITION)

  expect(structure.format).toBe('groups_knockout')
  expect(structure.groups_count).toBe(expected.groups)
  expect(structure.group_entries_count).toBe(expected.entries)
  expect(structure.group_games_count).toBe(expected.groupGames)
  expect(structure.origins_count).toBe(expected.origins)
  expect(structure.bracket_games_count).toBe(expected.bracketGames)
}

async function expectNoThirdPlace(page) {
  await expect(page.getByText('Partido por tercer puesto', { exact: true })).toHaveCount(0)
  await expect(page.getByText('3.º puesto', { exact: true })).toHaveCount(0)
  await expect(page.getByText('4.º puesto', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Semifinal', exact: true })).toHaveCount(0)
}

test('S3: dobles con grupos y eliminación directa posterior', async ({ page, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const timings = []
  const started = Date.now()
  const date = executionDate()
  let plan = null
  let beforeClose = null

  async function phase(title, body) {
    const phaseStarted = Date.now()
    await test.step(title, body)
    const seconds = ((Date.now() - phaseStarted) / 1000).toFixed(1)
    timings.push(`${title}: ${seconds}s`)
    console.error(`S3 fase ${title}: ${seconds}s`)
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

    await row.getByRole('link', { name: 'Ver detalle del torneo' }).click()
    await expect(page.getByRole('heading', { name: TOURNAMENT, exact: true })).toBeVisible()
  })

  await phase('competencia', async () => {
    await page.getByRole('button', { name: 'Nueva competencia' }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Nueva competencia' })
    await dialog.locator('#competition-name').fill(COMPETITION)
    await expect(dialog.locator('#competition-category option', { hasText: 'Libre' })).toHaveCount(1)
    await dialog.locator('#competition-category').selectOption({ label: 'Libre' })
    await dialog.locator('#competition-type').selectOption('doubles')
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
    await expect(row).toContainText('Dobles')
    await row.getByRole('link', { name: 'Ver detalle de la competencia' }).click()
    await expect(page.getByRole('heading', { name: COMPETITION, exact: true })).toBeVisible()
    await expect(page.getByText('Libre · Dobles')).toBeVisible()
    await expect(page.getByText('Sin grupos', { exact: true })).toBeVisible()
  })

  await phase('inscripción', async () => {
    await page.getByRole('button', { name: /Participantes/ }).click()
    const listed = page.getByRole('dialog', { name: 'Parejas inscriptos' })
    await expect(listed.getByText('Todavía no hay parejas inscriptos.')).toBeVisible()
    await listed.getByRole('link', { name: 'Gestionar inscripciones' }).click()
    await expect(page.getByRole('heading', { name: `Parejas inscriptos - ${COMPETITION}` })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Inscripción', exact: true })).toHaveCount(0)
    await expect(page.getByText('Todavía no hay parejas registrados.')).toBeVisible()

    await registerPair(page, PAIRS[0], { checkDuplicateSelection: true })
    await expectRegisteredPlayersBlocked(page)

    for (const pair of PAIRS.slice(1)) {
      await registerPair(page, pair)
    }

    for (const pair of PAIRS) {
      await expect(page.getByText(pairDisplayName(pair), { exact: true })).toBeVisible()
    }

    await expect(page.locator('article').filter({ hasText: ' / ' })).toHaveCount(4)
  })

  await phase('check-in', async () => {
    await page.getByRole('navigation', { name: 'breadcrumb' }).getByRole('link', { name: COMPETITION }).click()
    await expect(page.getByRole('heading', { name: COMPETITION, exact: true })).toBeVisible()
    await expect(page.getByText('4 inscriptos')).toBeVisible()
    await expect(page.getByText('4 parejas · 0 grupos')).toBeVisible()
    await openSection(page, /Check-in/)
    await expect(page.getByText('0 presentes · 8 pendientes')).toBeVisible()
    await expect(checkInCards(page)).toHaveCount(4)

    for (const [index, pair] of PAIRS.entries()) {
      const card = checkInCard(page, pair)
      await expect(card).toContainText(pairDisplayName(pair))
      await expect(card).toContainText(pair.members[0])
      await expect(card).toContainText(pair.members[1])
      await expect(card).toContainText('Pendientes')

      await card.getByRole('button', { name: pair.members[0] }).click()
      await expect(card).toContainText('Pareja incompleta')
      await expect(card.getByRole('button', { name: pair.members[0] })).toBeEnabled()

      await card.getByRole('button', { name: pair.members[1] }).click()
      await expect(card).toContainText('Pareja presente')

      if (index === 0) {
        await expect(page.getByText('Pareja incompleta')).toHaveCount(0)
      }
    }

    await expect(page.getByText('Pareja presente', { exact: true })).toHaveCount(4)
    await expect(page.getByText('8 presentes', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Presentes', exact: true }).click()
    await expect(page.getByText('Pareja presente', { exact: true })).toHaveCount(4)
    await page.getByRole('button', { name: 'Pendientes', exact: true }).click()
    await expect(page.getByText('No hay resultados para ese filtro.')).toBeVisible()
    await page.getByRole('button', { name: 'Todos', exact: true }).click()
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

    await expectStructure({ groups: 2, entries: 4, groupGames: 2, origins: 0, bracketGames: 0 })
  })

  const groups = {}

  await phase('partidos de grupo', async () => {
    for (const [groupName, split] of [
      ['Grupo A', true],
      ['Grupo B', false],
    ]) {
      await page.getByRole('row').filter({ hasText: groupName }).getByRole('link', { name: 'Ver partidos' }).click()
      await expect(page.getByRole('heading', { name: new RegExp(groupName) })).toBeVisible()
      groups[groupName] = await playGroup(page, { split })
      await page
        .getByRole('navigation', { name: 'breadcrumb' })
        .getByRole('link', { name: COMPETITION })
        .click()
      await expect(page.getByRole('heading', { name: COMPETITION, exact: true })).toBeVisible()
    }

    console.error(`S3 composición: ${JSON.stringify(groups)}`)
    await test.info().attach('grupos.json', {
      body: JSON.stringify(groups, null, 2),
      contentType: 'application/json',
    })

    await openSection(page, /Fase de grupos/)
    await expect(page.getByText('Posiciones definidas')).toHaveCount(2)
    await expect(page.getByText('Desempate')).toHaveCount(0)
    await expect(page.getByText('Lista para generar llave', { exact: true })).toBeVisible()
    await expectStructure({ groups: 2, entries: 4, groupGames: 2, origins: 0, bracketGames: 0 })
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
    await expect(summaryValue(page, 'Partidos')).toHaveText('1')
    await expect(summaryValue(page, 'Clasifican por grupo')).toHaveText('1')
    await expect(page.getByRole('heading', { name: 'Final', exact: true }).first()).toBeVisible()
    await expectNoThirdPlace(page)

    const article = bracketArticle(page, plan.final.winner, plan.final.loser)
    await expect(article).toHaveCount(1)
    await expectOrigins(article, plan.final.origins)
    await expectPairMembers(article, plan.final.winner)
    await expectPairMembers(article, plan.final.loser)

    for (const name of plan.eliminated) {
      await expect(page.getByText(name, { exact: true })).toHaveCount(0)
    }

    await expectStructure({ groups: 2, entries: 4, groupGames: 2, origins: 2, bracketGames: 1 })
  })

  await phase('final', async () => {
    await playFinal(page, plan.final)
    await expectNoThirdPlace(page)
    await expect(page.getByRole('button', { name: 'Generar siguiente ronda' })).toHaveCount(0)

    const champion = podiumCard(page, 'Campeón')
    await expect(champion).toContainText(plan.final.winner)
    await expect(champion).toContainText(plan.final.origins[plan.final.winner])
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.loser)
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.origins[plan.final.loser])
    await expect(page.getByText(/Detalle: (?:11-5, 11-5|5-11, 5-11)/)).toHaveCount(1)
    await expectStructure({ groups: 2, entries: 4, groupGames: 2, origins: 2, bracketGames: 1 })
  })

  await phase('clasificación final', async () => {
    await page.getByRole('link', { name: 'Volver al detalle de la competencia' }).click()
    await expect(page.getByText('Finalizada', { exact: true })).toBeVisible()

    const champion = page.locator('article').filter({ hasText: '🏆 Campeón' })
    await expect(champion).toContainText(plan.final.winner)
    await expect(champion).toContainText(pairMembersLabel(pairByName(plan.final.winner)))
    const runnerUp = page.locator('article').filter({ hasText: 'Subcampeón' })
    await expect(runnerUp).toContainText(plan.final.loser)
    await expect(runnerUp).toContainText(pairMembersLabel(pairByName(plan.final.loser)))
    await expect(page.locator('article').filter({ hasText: '🥉 3.º puesto' })).toHaveCount(0)
    await expect(page.locator('article').filter({ hasText: '4.º puesto' })).toHaveCount(0)

    beforeClose = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(beforeClose.tournament_status).toBe('draft')
    expectClassification(beforeClose.standings, plan)
    await expectStructure({ groups: 2, entries: 4, groupGames: 2, origins: 2, bracketGames: 1 })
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
    await expectStructure({ groups: 2, entries: 4, groupGames: 2, origins: 2, bracketGames: 1 })

    const catalog = await listTournaments()
    expect(catalog.names).toContain(TOURNAMENT)
    expect(catalog.names).not.toContain('S1 Singles')
    expect(catalog.names).not.toContain('S2 Singles')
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
    await expect(page.getByRole('button', { name: 'Cargar resultado' })).toHaveCount(0)

    await openSection(page, /Llave eliminatoria/)
    await page.getByRole('link', { name: 'Ver llave', exact: true }).click()
    await expect(page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${COMPETITION}`) })).toBeVisible()
    await expect(podiumCard(page, 'Campeón')).toContainText(plan.final.winner)
    await expect(podiumCard(page, 'Campeón')).toContainText(plan.final.origins[plan.final.winner])
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.loser)
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.origins[plan.final.loser])
    await expectPairMembers(bracketArticle(page, plan.final.winner, plan.final.loser), plan.final.winner)
    await expectPairMembers(bracketArticle(page, plan.final.winner, plan.final.loser), plan.final.loser)
    await expect(page.getByRole('button', { name: 'Cargar resultado' })).toHaveCount(0)
    await expectNoThirdPlace(page)

    await page.getByRole('link', { name: 'Volver al detalle de la competencia' }).click()
    await expect(page.getByRole('heading', { name: COMPETITION, exact: true })).toBeVisible()
    await openSection(page, /Fase de grupos/)
    await page.getByRole('row').filter({ hasText: 'Grupo A' }).getByRole('link', { name: 'Abrir grupo' }).click()
    await expect(page.getByRole('heading', { name: /Grupo A/ })).toBeVisible()
    await expect(page.getByText('2 parejas · 1 partido · 1 finalizado · clasifican 1')).toBeVisible()
    await page.locator('details').filter({ hasText: 'Ronda 1' }).locator('summary').click()
    await expect(page.getByText(`Ganador: ${groups['Grupo A'].first}`)).toBeVisible()
    await expect(page.getByText(/Detalle: (?:11-5, 5-11, 11-5|5-11, 11-5, 5-11)/)).toHaveCount(1)
    await expectPairStandings(page, groups['Grupo A'])
    await expect(page.getByRole('button', { name: 'Cargar resultado' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Generar todos contra todos' })).toHaveCount(0)
  })

  const total = ((Date.now() - started) / 1000).toFixed(1)
  timings.push(`total: ${total}s`)
  console.error(`S3 total: ${total}s`)
  await test.info().attach('tiempos.txt', {
    body: timings.join('\n'),
    contentType: 'text/plain',
  })

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})
