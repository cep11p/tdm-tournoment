import { loginAs } from '../../e2e/support/auth.js'
import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { readCompetitionStructure } from '../support/competitionStructure.js'
import {
  expectedClassification,
  planFromSemifinals,
  PLAYERS,
} from '../support/directKnockout.js'
import { organizerCredentials } from '../support/env.js'
import { readFinalStandings } from '../support/finalStandings.js'
import { expect, test } from '../support/fixture.js'
import { fillSets, STRAIGHT_SETS } from '../support/recordSet.js'
import { listTournaments } from '../support/reset.js'

const TOURNAMENT = 'S2 Singles'
const COMPETITION = 'Singles S2'
const LOCATION = 'Sede E2E'
const GROUP_ORIGIN = /\d\.º · /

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

async function openSection(page, name) {
  const toggle = page.getByRole('button', { name })
  const expanded = await toggle.getAttribute('aria-expanded')

  if (expanded !== 'true') {
    await toggle.click()
  }
}

function bracketArticle(page, left, right) {
  return page.locator('article').filter({ hasText: left }).filter({ hasText: right })
}

async function expectNoGroupOrigin(scope) {
  await expect(scope).not.toContainText(GROUP_ORIGIN)
  await expect(scope).not.toContainText('Grupo A')
  await expect(scope).not.toContainText('Grupo B')
}

async function expectNoGroupStage(page) {
  await expect(page.getByRole('button', { name: /Fase de grupos/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Generar grupos' })).toHaveCount(0)
  await expect(page.getByText('Fase de grupos')).toHaveCount(0)
  await expect(page.getByText('Grupo A', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Grupo B', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Ver partidos' })).toHaveCount(0)
  await expect(page.getByText('Mesa del grupo')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Mesas en juego', exact: true })).toHaveCount(0)
}

async function expectNoPersistedGroups(bracketGamesCount) {
  const structure = await readCompetitionStructure(TOURNAMENT, COMPETITION)

  expect(structure.format).toBe('knockout_direct')
  expect(structure.groups_count).toBe(0)
  expect(structure.group_entries_count).toBe(0)
  expect(structure.group_games_count).toBe(0)
  expect(structure.origins_count).toBe(0)
  expect(structure.bracket_games_count).toBe(bracketGamesCount)
}

async function readSemifinalPairs(page) {
  const articles = page.locator('article')
  const count = await articles.count()
  const pairs = []

  for (let index = 0; index < count; index += 1) {
    const text = await articles.nth(index).innerText()
    const present = PLAYERS.filter((name) => text.includes(name))

    if (present.length === 2) {
      pairs.push(present)
    }
  }

  return pairs
}

async function playBracketMatch(page, match) {
  const article = bracketArticle(page, match.winner, match.loser)
  await expect(article).toHaveCount(1)
  await expect(article).toContainText(match.winner)
  await expect(article).toContainText(match.loser)
  await expectNoGroupOrigin(article)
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
  await expectNoGroupOrigin(article)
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
  await expect(block).toContainText(match.winner)
  await expect(block).toContainText(match.loser)
  await expectNoGroupOrigin(block)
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
  expect(rows).toHaveLength(4)
  expect(rows).toEqual(expectedClassification(plan))
  expect(rows.some((row) => row.source === 'group_stage' || row.source === 'not_in_draw')).toBe(false)
}

// Pendiente: con menos de 2 inscriptos, eliminación directa reutiliza
// «Se requieren al menos 2 jugadores inscriptos para generar grupos.»
// No se corrige en esta etapa.

test('S2: singles con eliminación directa', async ({ page, diagnostics }) => {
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
    console.error(`S2 fase ${title}: ${seconds}s`)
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
    await dialog.locator('#competition-format').selectOption('knockout_direct')
    await expect(
      dialog.getByText(
        'En eliminación directa, todos los inscriptos pasan directamente a la llave. No se generan grupos ni tablas de posiciones.',
      ),
    ).toBeVisible()
    await expect(dialog.locator('#competition-qualified-per-group')).toHaveCount(0)
    await expect(dialog.locator('#competition-group-stage-best-of')).toHaveCount(0)
    await dialog.locator('#competition-points-per-set').fill('11')
    await dialog.getByRole('radio', { name: /Partido por tercer puesto/ }).check()

    for (const id of [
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
    await expect(row).toContainText('Eliminación directa')
    await expect(row).toContainText('Esperando inscriptos')
    await row.getByRole('link', { name: 'Ver detalle de la competencia' }).click()
    await expect(page.getByRole('heading', { name: COMPETITION, exact: true })).toBeVisible()
    await expect(page.getByText('Libre · Individual')).toBeVisible()
    await expect(page.getByText('Esperando inscriptos', { exact: true })).toBeVisible()
    await expect(page.getByText('No hay partidos generados')).toBeVisible()
    await expectNoGroupStage(page)
    await expectNoPersistedGroups(0)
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

    await expect(dialog.getByText('4 seleccionados')).toBeVisible()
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
    await expect(page.getByText('Presente', { exact: true })).toHaveCount(4)
    await page.getByRole('button', { name: 'Pendientes', exact: true }).click()
    await expect(page.getByText('No hay resultados para ese filtro.')).toBeVisible()
    await expectNoGroupStage(page)
    await expect(page.getByText('Lista para generar llave', { exact: true })).toBeVisible()
    await expectNoPersistedGroups(0)
  })

  await phase('llave', async () => {
    await openSection(page, /Llave eliminatoria/)
    await expect(
      page.getByText('Esta competencia es de eliminación directa. La llave se generará con los 4 jugadores inscriptos.'),
    ).toBeVisible()
    await page.getByRole('link', { name: 'Generar llave', exact: true }).click()
    await expect(page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${COMPETITION}`) })).toBeVisible()
    await expect(page.getByText('La llave se genera directamente con los jugadores inscriptos.')).toBeVisible()
    await page.getByRole('button', { name: 'Generar llave eliminatoria' }).click()
    await expect(summaryValue(page, 'Tamaño')).toHaveText('4')
    await expect(summaryValue(page, 'Pases directos')).toHaveText('0')
    await expect(summaryValue(page, 'Ronda inicial')).toHaveText('Semifinal')
    await expect(summaryValue(page, 'Partidos')).toHaveText('2')
    await expect(page.getByRole('heading', { name: 'Semifinal', exact: true }).first()).toBeVisible()
    await expect(page.getByText('Clasifican por grupo')).toHaveCount(0)
    await expect(page.getByText('BYE')).toHaveCount(0)
    await expect(page.getByText(GROUP_ORIGIN)).toHaveCount(0)
    await expectNoGroupOrigin(page.locator('body'))

    const pairs = await readSemifinalPairs(page)
    expect(pairs).toHaveLength(2)
    plan = planFromSemifinals(pairs)

    const seen = pairs.flat()
    expect(new Set(seen).size).toBe(4)
    for (const player of PLAYERS) {
      expect(seen).toContain(player)
      await expect(page.getByText(player, { exact: true }).first()).toBeVisible()
    }

    for (const match of plan.semifinals) {
      const article = bracketArticle(page, match.winner, match.loser)
      await expect(article).toHaveCount(1)
      await expectNoGroupOrigin(article)
    }

    await expectNoPersistedGroups(2)
    console.error(`S2 llave: ${JSON.stringify(plan.semifinals)}`)
    await test.info().attach('llave.json', {
      body: JSON.stringify(plan, null, 2),
      contentType: 'application/json',
    })
  })

  await phase('semifinales', async () => {
    for (const match of plan.semifinals) {
      await playBracketMatch(page, match)
    }

    await expect(page.getByRole('button', { name: 'Generar siguiente ronda' })).toBeVisible()
    await expect(page.getByText(GROUP_ORIGIN)).toHaveCount(0)
    await expectNoPersistedGroups(2)
  })

  await phase('final y tercer puesto', async () => {
    await page.getByRole('button', { name: 'Generar siguiente ronda' }).click()
    await expect(page.getByText('Partido por tercer puesto', { exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Final', exact: true }).first()).toBeVisible()

    const third = thirdPlaceBlock(page)
    await expect(third).toContainText(plan.third.winner)
    await expect(third).toContainText(plan.third.loser)
    await expectNoGroupOrigin(third)

    const finalArticle = bracketArticle(page, plan.final.winner, plan.final.loser)
    await expect(finalArticle).toHaveCount(1)
    await expectNoGroupOrigin(finalArticle)
    await expect(page.getByText(GROUP_ORIGIN)).toHaveCount(0)

    await playThirdPlace(page, plan.third)
    await playBracketMatch(page, plan.final)

    const champion = podiumCard(page, 'Campeón')
    await expect(champion).toContainText(plan.final.winner)
    await expectNoGroupOrigin(champion)
    await expect(podiumCard(page, 'Subcampeón')).toContainText(plan.final.loser)
    await expectNoGroupOrigin(podiumCard(page, 'Subcampeón'))
    await expect(podiumCard(page, '3.º puesto')).toContainText(plan.third.winner)
    await expectNoGroupOrigin(podiumCard(page, '3.º puesto'))
    await expect(podiumCard(page, '4.º puesto')).toContainText(plan.third.loser)
    await expectNoGroupOrigin(podiumCard(page, '4.º puesto'))
    await expectNoPersistedGroups(4)
  })

  await phase('clasificación final', async () => {
    await page.getByRole('link', { name: 'Volver al detalle de la competencia' }).click()
    await expect(page.getByText('Finalizada', { exact: true })).toBeVisible()
    await expect(page.locator('article').filter({ hasText: '🏆 Campeón' })).toContainText(plan.final.winner)
    await expect(page.locator('article').filter({ hasText: 'Subcampeón' })).toContainText(plan.final.loser)
    await expect(page.locator('article').filter({ hasText: '🥉 3.º puesto' })).toContainText(plan.third.winner)
    await expect(page.locator('article').filter({ hasText: '4.º puesto' })).toContainText(plan.third.loser)
    await expectNoGroupStage(page)
    await expect(page.getByText(GROUP_ORIGIN)).toHaveCount(0)

    beforeClose = await readFinalStandings(TOURNAMENT, COMPETITION)
    expect(beforeClose.tournament_status).toBe('draft')
    expectClassification(beforeClose.standings, plan)
    await expectNoPersistedGroups(4)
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
    expect(afterClose.standings).toEqual(beforeClose.standings)
    await expectNoPersistedGroups(4)

    const catalog = await listTournaments()
    expect(catalog.names).toContain(TOURNAMENT)
    expect(catalog.names).not.toContain('S1 Singles')
  })

  const total = ((Date.now() - started) / 1000).toFixed(1)
  timings.push(`total: ${total}s`)
  console.error(`S2 total: ${total}s`)
  await test.info().attach('tiempos.txt', {
    body: timings.join('\n'),
    contentType: 'text/plain',
  })

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})
