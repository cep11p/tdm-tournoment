import { expect } from './fixture.js'
import { openSection } from './ui.js'

const THIRD_PLACE_RADIO = {
  playoff: /Partido por tercer puesto/,
  none: /Sin tercer puesto/,
  shared: /Compartido/,
}

const BEST_OF_FIELDS = [
  ['groupStage', 'competition-group-stage-best-of'],
  ['knockoutStage', 'competition-knockout-stage-best-of'],
  ['semifinal', 'competition-semifinal-best-of'],
  ['final', 'competition-final-best-of'],
]

async function clickVisibleButton(page, name) {
  const buttons = page.getByRole('button', { name })
  const count = await buttons.count()

  for (let index = 0; index < count; index += 1) {
    const button = buttons.nth(index)

    if (await button.isVisible()) {
      await button.click()
      return
    }
  }

  throw new Error(`No hay un botón visible «${name}».`)
}

export async function createTournament(page, { name, location, date }) {
  await page.getByRole('button', { name: 'Nuevo torneo' }).click()
  const dialog = page.getByRole('dialog', { name: 'Nuevo torneo' })
  await dialog.locator('#tournament-name').fill(name)
  await dialog.locator('#tournament-location').fill(location)
  await dialog.locator('#tournament-start-date').fill(date)
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click()
  await expect(dialog).toBeHidden()
}

export async function openCreateCompetitionDialog(page) {
  await clickVisibleButton(page, 'Nueva competencia')
  const dialog = page.getByRole('dialog', { name: 'Nueva competencia' })
  await expect(dialog).toBeVisible()
  return dialog
}

export async function fillCompetitionBasics(dialog, { name, category, type }) {
  await dialog.locator('#competition-name').fill(name)
  await expect(dialog.locator('#competition-category option', { hasText: category })).toHaveCount(1)
  await dialog.locator('#competition-category').selectOption({ label: category })
  await dialog.locator('#competition-type').selectOption(type)
}

export async function fillTeamSetup(dialog, { teamSize, teamTieFormatLabel }) {
  await dialog.locator('#competition-team-size').fill(String(teamSize))
  await expect(
    dialog.locator('#competition-team-tie-format option', { hasText: teamTieFormatLabel }),
  ).toHaveCount(1)
  const formatValue = await dialog
    .locator('#competition-team-tie-format option', { hasText: teamTieFormatLabel })
    .getAttribute('value')
  await dialog.locator('#competition-team-tie-format').selectOption(formatValue)
  await expect(dialog.locator('#competition-team-tie-format')).toHaveValue(formatValue)
}

export async function fillCompetitionRules(dialog, options) {
  await dialog.locator('#competition-format').selectOption(options.format)
  await dialog.locator('#competition-points-per-set').fill(String(options.pointsPerSet))

  if (options.qualifiedPerGroup !== undefined) {
    await dialog.locator('#competition-qualified-per-group').fill(String(options.qualifiedPerGroup))
  }

  const thirdPlace = THIRD_PLACE_RADIO[options.thirdPlace]

  if (!thirdPlace) {
    throw new Error(`Modalidad de tercer puesto desconocida: ${options.thirdPlace ?? '-'}.`)
  }

  await dialog.getByRole('radio', { name: thirdPlace }).check()

  const bestOf = options.bestOf ?? {}

  for (const [key, id] of BEST_OF_FIELDS) {
    if (bestOf[key] === undefined) {
      continue
    }

    await dialog.locator(`#${id}`).selectOption(String(bestOf[key]))
    await expect(dialog.locator(`#${id}`)).toHaveValue(String(bestOf[key]))
  }
}

export async function fillCompetitionForm(dialog, options) {
  await fillCompetitionBasics(dialog, options)

  if (options.type === 'team') {
    if (options.teamSize === undefined || !options.teamTieFormatLabel) {
      throw new Error('Una competencia por equipos pide tamaño y formato de enfrentamiento.')
    }

    await fillTeamSetup(dialog, options)
  }

  await fillCompetitionRules(dialog, options)
}

export async function saveCompetition(dialog) {
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click()
  await expect(dialog).toBeHidden()
}

export async function openSinglesRegistration(page, competitionName) {
  await page.getByRole('button', { name: /Participantes/ }).click()
  const listed = page.getByRole('dialog', { name: 'Jugadores inscriptos' })
  await listed.getByRole('link', { name: 'Gestionar inscripciones' }).click()
  await expect(page.getByRole('heading', { name: new RegExp(competitionName) })).toBeVisible()
  await page.getByRole('button', { name: 'Inscripción', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Inscribir jugadores' })
  await expect(dialog).toBeVisible()
  return dialog
}

export async function findSinglesPlayerRow(dialog, player) {
  await dialog.getByLabel('Buscar jugador').fill(player.split(' ').at(-1))
  await dialog.getByRole('button', { name: 'Buscar', exact: true }).click()
  const row = dialog.getByRole('row', { name: new RegExp(player) })
  await expect(row).toBeVisible()
  return row
}

export async function confirmSinglesRegistration(dialog) {
  await dialog.getByRole('button', { name: 'Confirmar inscripción' }).click()
  await expect(dialog).toBeHidden()
}

function competitionIdFromPage(page) {
  const match = new URL(page.url()).pathname.match(/^\/competitions\/(\d+)\/?$/)

  if (!match) {
    throw new Error('La acreditación masiva necesita el detalle de la competencia.')
  }

  return match[1]
}

function isMarkAllPresentResponse(response, competitionId) {
  if (response.request().method() !== 'POST') {
    return false
  }

  try {
    if (new URL(response.url()).pathname !== `/api/v1/competitions/${competitionId}/check-in/bulk`) {
      return false
    }

    return response.request().postDataJSON()?.action === 'mark_all_present'
  } catch {
    return false
  }
}

export async function markAllPresent(page) {
  const competitionId = competitionIdFromPage(page)
  const toggle = page.getByRole('button', { name: /Check-in/ })
  await expect(toggle).toBeVisible()
  await expect(toggle).toContainText(/presente|pendiente/)

  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click()
  }

  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  const button = page.getByRole('button', { name: 'Marcar todos presentes' })
  await expect(button).toBeVisible()
  const completed = page.waitForResponse((response) => isMarkAllPresentResponse(response, competitionId))

  await button.click()
  expect((await completed).status()).toBe(200)
  await expect(button).toBeEnabled()
  await expect(page.getByText('Presente', { exact: true }).first()).toBeVisible()
}

export async function openGenerateGroupsDialog(page) {
  await openSection(page, /Fase de grupos/)
  await page.getByRole('button', { name: 'Generar grupos', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Generar grupos aleatorios' })
  await expect(dialog).toBeVisible()
  return dialog
}

export async function confirmGenerateGroups(dialog) {
  await dialog.getByRole('button', { name: 'Confirmar generación' }).click()
  await expect(dialog).toBeHidden()
}

export async function openBracketGeneration(page, competitionName) {
  await page.getByRole('link', { name: 'Generar llave', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: new RegExp(`Llave eliminatoria - ${competitionName}`) }),
  ).toBeVisible()
}

export async function generateBracket(page) {
  await page.getByRole('button', { name: 'Generar llave eliminatoria' }).click()
}

export async function generateNextRound(page) {
  await page.getByRole('button', { name: 'Generar siguiente ronda' }).click()
}

export async function openCloseTournamentDialog(page) {
  await page.getByRole('button', { name: 'Finalizar torneo' }).click()
  const dialog = page.getByRole('dialog', { name: 'Finalizar torneo' })
  await expect(dialog).toBeVisible()
  return dialog
}

export async function confirmCloseTournament(dialog) {
  await dialog.getByRole('checkbox', { name: /modificaciones deportivas/ }).check()
  await dialog.getByRole('button', { name: 'Finalizar torneo' }).click()
  await expect(dialog).toBeHidden()
}

export async function expectTournamentClosed(page) {
  await expect(page.getByText('Finalizado', { exact: true })).toBeVisible()
  await expect(page.getByText(/Cerrado el/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Finalizar torneo' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Nueva competencia' })).toHaveCount(0)
}
