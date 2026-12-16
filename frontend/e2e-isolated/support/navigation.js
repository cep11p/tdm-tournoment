import { expect } from './fixture.js'
import { loginAsRole } from './roleAuth.js'

export function tournamentRow(page, name) {
  return page.getByRole('row').filter({
    has: page.getByText(name, { exact: true }),
  })
}

export function competitionRow(page, name) {
  return page.getByRole('row').filter({
    has: page.getByText(name, { exact: true }),
  })
}

export async function loginAsOrganizer(page) {
  const profile = await loginAsRole(page, 'organizer')
  await page.getByRole('navigation').getByRole('link', { name: 'Torneos', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()
  return profile
}

export async function openTournamentByName(page, name) {
  const row = tournamentRow(page, name)
  await expect(row).toHaveCount(1)
  await row.getByRole('link', { name: 'Ver detalle del torneo' }).click()
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
}

export async function openCompetitionByName(page, name) {
  const row = competitionRow(page, name)
  await expect(row).toHaveCount(1)
  const checkIn = page.waitForResponse((response) => {
    if (response.request().method() !== 'GET') {
      return false
    }

    try {
      return /\/api\/v1\/competitions\/\d+\/check-in$/.test(new URL(response.url()).pathname)
    } catch {
      return false
    }
  })
  await row.getByRole('link', { name: 'Ver detalle de la competencia' }).click()
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  await checkIn
}

export async function backToCompetition(page, name) {
  await page
    .getByRole('navigation', { name: 'breadcrumb' })
    .getByRole('link', { name, exact: true })
    .click()
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
}

export async function backToTournament(page, name) {
  await page.getByRole('link', { name: 'Volver al torneo' }).click()
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
}

export async function backToCompetitionDetail(page, name) {
  await page.getByRole('link', { name: 'Volver al detalle de la competencia' }).click()
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
}
