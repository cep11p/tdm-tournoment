import { loginAs } from '../../e2e/support/auth.js'
import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { organizerCredentials } from '../support/env.js'
import { readFinalStandings } from '../support/finalStandings.js'
import { expect, test } from '../support/fixture.js'
import {
  betterPlayer,
  isSamePair,
  knockoutPlan,
  PLAYERS,
  rankGroup,
} from '../support/groupRanking.js'
import {
  fillSets,
  lockedOpeningTally,
  SPLIT_DECIDER,
  SPLIT_OPENING,
  STRAIGHT_SETS,
} from '../support/recordSet.js'
import { listTournaments } from '../support/reset.js'

const TOURNAMENT = 'S1 Singles'
const COMPETITION = 'Singles S1'
const LOCATION = 'Sede E2E'

function executionDate() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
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

async function readGroupNames(page) {
  const names = []

  for (const name of PLAYERS) {
    if ((await page.getByRole('cell', { name: new RegExp(name) }).count()) > 0) {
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

async function playCurrentGroupMatch(page, ranked, { split }) {
  const dialog = resultDialog(page)
  const label = await matchupLabel(dialog)
  const [left, right] = label.split(' vs ').map((name) => name.trim())
  const winner = betterPlayer(left, right, ranked)
  const useSplit = split && isSamePair(left, right, [ranked.first, ranked.second])

  await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()

  if (useSplit) {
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
    return { label, split: true }
  }

  await fillSets(dialog, STRAIGHT_SETS.map((set) => ({ ...set, winner })))
  await dialog.getByRole('button', { name: 'Guardar resultado' }).click()
  return { label, split: false }
}

async function playGroup(page, { split }) {
  await expect(page.getByRole('columnheader', { name: 'Participante' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Generar todos contra todos' })).toHaveCount(0)
  await expect(page.getByText('Mesa del grupo')).toHaveCount(0)

  const names = await readGroupNames(page)
  expect(names).toHaveLength(3)
  const ranked = rankGroup(names)
  let sawSplit = false

  await page.locator('details[open]').getByRole('button', { name: 'Cargar resultado' }).first().click()

  for (let played = 0; played < 3; played += 1) {
    const dialog = resultDialog(page)
    await expect(dialog).toBeVisible()
    const current = await playCurrentGroupMatch(page, ranked, { split })
    sawSplit = sawSplit || current.split

    if (played < 2) {
      await expect(dialog.getByText(/ vs /).first()).not.toHaveText(current.label)
    } else {
      await expect(dialog.getByText('Resultado registrado correctamente.')).toBeVisible()
      await expect(dialog.getByText('Este partido ya tiene resultado')).toBeVisible()
      await dialog.getByRole('button', { name: 'Cancelar' }).click()
      await expect(dialog).toBeHidden()
    }
  }

  await expect(page.getByText('Todos los partidos finalizados')).toBeVisible()
  await expect(page.getByText('Desempate')).toHaveCount(0)
  await expectStanding(page, ranked.first, { position: 1, won: 2, lost: 0, status: 'Clasifica' })
  await expectStanding(page, ranked.second, { position: 2, won: 1, lost: 1, status: 'Clasifica' })
  await expectStanding(page, ranked.third, { position: 3, won: 0, lost: 2, status: 'Eliminado' })

  if (split) {
    expect(sawSplit).toBe(true)
    await expect(page.getByText(/Detalle: (?:11-5, 5-11, 11-5|5-11, 11-5, 5-11)/)).toHaveCount(1)
    await expect(page.getByText(/Detalle: (?:11-5, 11-5|5-11, 5-11)/)).toHaveCount(2)
  }

  return ranked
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

async function playBracketMatch(page, match) {
  const article = bracketArticle(page, match.winner, match.loser)
  await expect(article).toHaveCount(1)
  await expectOrigins(article, match.origins)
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
}

function thirdPlaceBlock(page) {
  return page
    .locator('div')
    .filter({ hasText: 'Partido por tercer puesto' })
    .filter({ has: page.getByRole('button', { name: 'Cargar resultado' }) })
    .last()
}

async function playThirdPlace(page, match) {
  const block = thirdPlaceBlock(page)
  await expectOrigins(block, match.origins)
  await block.getByRole('button', { name: 'Cargar resultado' }).click()

  const dialog = resultDialog(page)
  await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()
  await fillSets(
    dialog,
    STRAIGHT_SETS.map((set) => ({ ...set, winner: match.winner })),
  )
  await dialog.getByRole('button', { name: 'Guardar resultado' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText(`Ganador: ${match.winner}`).first()).toBeVisible()
}

function podiumCard(page, title) {
  return page.getByText(title, { exact: true }).locator('xpath=ancestor::article[1]')
}

function expectClassification(rows, plan) {
  expect(rows).toHaveLength(6)
  expect(rows.slice(0, 4)).toEqual([
    { display_name: plan.final.winner, position: 1, position_range_end: 1, source: 'final' },
    { display_name: plan.final.loser, position: 2, position_range_end: 2, source: 'final' },
    { display_name: plan.third.winner, position: 3, position_range_end: 3, source: 'third_place_playoff' },
    { display_name: plan.third.loser, position: 4, position_range_end: 4, source: 'third_place_playoff' },
  ])

  const tied = [...rows.slice(4)].sort((left, right) =>
    left.display_name.localeCompare(right.display_name, 'es'),
  )

  expect(tied).toEqual(
    [...plan.eliminated]
      .sort((left, right) => left.localeCompare(right, 'es'))
      .map((display_name) => ({
        display_name,
        position: 5,
        position_range_end: 6,
        source: 'group_stage',
      })),
  )
}

test('S1: singles con grupos y eliminatoria', async ({ page, diagnostics }) => {
  test.setTimeout(360_000)

  const allocation = watchAllocationTraffic(page)
  const timings = []
  const started = Date.now()
  const date = executionDate()
  let plan = null

  async function phase(title, body) {
    const phaseStarted = Date.now()
    await test.step(title, body)
    const seconds = ((Date.now() - phaseStarted) / 1000).toFixed(1)
    timings.push(`${title}: ${seconds}s`)
    console.error(`S1 fase ${title}: ${seconds}s`)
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

    await row.getByRole('link', { name: 'Ver detalle del torneo' }).click()
    await expect(page.getByRole('heading', { name: TOURNAMENT, exact: true })).toBeVisible()
  })

  await phase('competencia', async () => {
    await page.getByRole('button', { name: 'Nueva competencia' }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Nueva competencia' })
    await dialog.locator('#competition-name').fill(COMPETITION)
    await expect(dialog.locator('#competition-category option', { hasText: 'Libre' })).toHaveCount(1)
    await dialog.locator('#competition-category').selectOption({ label: 'Libre' })
    await dialog.locator('#competition-type').selectOption('singles')
    await dialog.locator('#competition-format').selectOption('groups_knockout')
    await dialog.locator('#competition-points-per-set').fill('11')
    await dialog.locator('#competition-qualified-per-group').fill('2')
    await dialog.getByRole('radio', { name: /Partido por tercer puesto/ }).check()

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
    await row.getByRole('link', { name: 'Ver detalle de la competencia' }).click()
    await expect(page.getByRole('heading', { name: COMPETITION, exact: true })).toBeVisible()
    await expect(page.getByText('Libre · Individual')).toBeVisible()
    await expect(page.getByText('Sin grupos', { exact: true })).toBeVisible()
  })

  await phase('inscripción', async () => {
    await page.getByRole('button', { name: /Participantes/ }).click()
    const listed = page.getByRole('dialog', { name: 'Jugadores inscriptos' })
    await listed.getByRole('link', { name: 'Gestionar inscripciones' }).click()
    await expect(page.getByRole('heading', { name: new RegExp(COMPETITION) })).toBeVisible()
    await page.getByRole('button', { name: 'Inscripción', exact: true }).click()

    const dialog = page.getByRole('dialog', { name: 'Inscribir jugadores' })

    for (const player of PLAYERS) {
      await dialog.getByLabel('Buscar jugador').fill(player.split(' ').at(-1))
      await dialog.getByRole('button', { name: 'Buscar', exact: true }).click()
      const row = dialog.getByRole('row', { name: new RegExp(player) })
      await expect(row).toBeVisible()
      await expect(row).toContainText('Sin categoría')
      await row.getByRole('checkbox').check()
    }

    await expect(dialog.getByText('6 seleccionados')).toBeVisible()
    await dialog.getByRole('button', { name: 'Confirmar inscripción' }).click()
    await expect(dialog).toBeHidden()

    for (const player of PLAYERS) {
      await expect(page.getByText(player, { exact: true })).toBeVisible()
    }
  })

  await phase('check-in', async () => {
    await page.getByRole('navigation', { name: 'breadcrumb' }).getByRole('link', { name: COMPETITION }).click()
    await openSection(page, /Check-in/)
    await page.getByRole('button', { name: 'Marcar todos presentes' }).click()
    await expect(page.getByText('Presente', { exact: true })).toHaveCount(6)
    await page.getByRole('button', { name: 'Pendientes', exact: true }).click()
    await expect(page.getByText('No hay resultados para ese filtro.')).toBeVisible()
  })

  await phase('grupos', async () => {
    await openSection(page, /Fase de grupos/)
    await page.getByRole('button', { name: 'Generar grupos', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Generar grupos aleatorios' })
    await expect(dialog.getByRole('spinbutton', { name: 'Cantidad de grupos' })).toHaveValue('2')
    await expect(dialog.getByText('6 jugadores · 2 grupos')).toBeVisible()
    await expect(dialog.getByText('Distribución estimada: 3 y 3 jugadores')).toBeVisible()
    await dialog.getByRole('button', { name: 'Confirmar generación' }).click()
    await expect(dialog).toBeHidden()

    for (const groupName of ['Grupo A', 'Grupo B']) {
      const row = page.getByRole('row').filter({ hasText: groupName })
      await expect(row.getByRole('cell').nth(1)).toHaveText('3')
      await expect(row.getByRole('cell').nth(2)).toHaveText('0/3')
    }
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

    console.error(`S1 composición: ${JSON.stringify(groups)}`)
    await test.info().attach('grupos.json', {
      body: JSON.stringify(groups, null, 2),
      contentType: 'application/json',
    })

    await openSection(page, /Fase de grupos/)
    await expect(page.getByText('Posiciones definidas')).toHaveCount(2)
    await expect(page.getByText('Desempate')).toHaveCount(0)
    await expect(page.getByText('Lista para generar llave', { exact: true })).toBeVisible()
  })

  plan = knockoutPlan(groups['Grupo A'], groups['Grupo B'])

  await phase('llave', async () => {
    await page.getByRole('link', { name: 'Generar llave', exact: true }).click()
    await expect(page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${COMPETITION}`) })).toBeVisible()
    await page.getByRole('button', { name: 'Generar llave eliminatoria' }).click()
    await expect(summaryValue(page, 'Tamaño')).toHaveText('4')
    await expect(summaryValue(page, 'Pases directos')).toHaveText('0')
    await expect(summaryValue(page, 'Ronda inicial')).toHaveText('Semifinal')
    await expect(summaryValue(page, 'Partidos')).toHaveText('2')
    await expect(page.getByRole('heading', { name: 'Semifinal', exact: true }).first()).toBeVisible()

    for (const match of plan.semifinals) {
      await expectOrigins(bracketArticle(page, match.winner, match.loser), match.origins)
    }

    for (const name of plan.eliminated) {
      await expect(page.getByText(name, { exact: true })).toHaveCount(0)
    }
  })

  await phase('semifinales', async () => {
    for (const match of plan.semifinals) {
      await playBracketMatch(page, match)
    }

    await expect(page.getByRole('button', { name: 'Generar siguiente ronda' })).toBeVisible()
  })

  await phase('final y tercer puesto', async () => {
    await page.getByRole('button', { name: 'Generar siguiente ronda' }).click()
    await expect(page.getByText('Partido por tercer puesto', { exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Final', exact: true }).first()).toBeVisible()
    await expectOrigins(thirdPlaceBlock(page), plan.third.origins)
    await expectOrigins(bracketArticle(page, plan.final.winner, plan.final.loser), plan.final.origins)

    await playThirdPlace(page, plan.third)
    await playBracketMatch(page, plan.final)

    const champion = podiumCard(page, 'Campeón')
    await expect(champion).toContainText(plan.final.winner)
    await expect(champion).toContainText(plan.final.origins[plan.final.winner])
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.loser)
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.origins[plan.final.loser])
    await expect(podiumCard(page, '3.º puesto')).toContainText(plan.third.winner)
    await expect(podiumCard(page, '3.º puesto')).toContainText(plan.third.origins[plan.third.winner])
    await expect(podiumCard(page, '4.º puesto')).toContainText(plan.third.loser)
    await expect(podiumCard(page, '4.º puesto')).toContainText(plan.third.origins[plan.third.loser])
  })

  await phase('clasificación final', async () => {
    await page.getByRole('link', { name: 'Volver al detalle de la competencia' }).click()
    await expect(page.getByText('Finalizada', { exact: true })).toBeVisible()
    await expect(page.locator('article').filter({ hasText: '🏆 Campeón' })).toContainText(plan.final.winner)
    await expect(page.locator('article').filter({ hasText: 'Subcampeón' })).toContainText(plan.final.loser)
    await expect(page.locator('article').filter({ hasText: '🥉 3.º puesto' })).toContainText(plan.third.winner)
    await expect(page.locator('article').filter({ hasText: '4.º puesto' })).toContainText(plan.third.loser)

    const beforeClose = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(beforeClose.tournament_status).toBe('draft')
    expectClassification(beforeClose.standings, plan)
  })

  await phase('cierre', async () => {
    await page.getByRole('link', { name: 'Volver al torneo' }).click()
    await expect(page.getByRole('heading', { name: TOURNAMENT, exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Finalizar torneo' }).click()

    const dialog = page.getByRole('dialog', { name: 'Finalizar torneo' })
    await expect(dialog.getByText(`Campeón: ${plan.final.winner}`)).toBeVisible()
    await expect(dialog.getByText(`Subcampeón: ${plan.final.loser}`)).toBeVisible()
    await expect(dialog.getByText(`3.º puesto: ${plan.third.winner}`)).toBeVisible()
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
    await expect(results).toContainText(`3.º puesto: ${plan.third.winner}`)

    const afterClose = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(afterClose.tournament_status).toBe('finished')
    expectClassification(afterClose.standings, plan)
  })

  const total = ((Date.now() - started) / 1000).toFixed(1)
  timings.push(`total: ${total}s`)
  console.error(`S1 total: ${total}s`)
  await test.info().attach('tiempos.txt', {
    body: timings.join('\n'),
    contentType: 'text/plain',
  })

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})
