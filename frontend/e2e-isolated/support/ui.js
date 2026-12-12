import { expect } from './fixture.js'

export const DEFAULT_LOCATION = 'Sede E2E'

export function executionDate() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

export function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function summaryValue(page, label) {
  return page
    .locator('dt')
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator('xpath=following-sibling::dd[1]')
}

export function resultDialog(page) {
  return page.getByRole('dialog', { name: 'Cargar resultado' })
}

export async function matchupLabel(dialog) {
  return (await dialog.getByText(/ vs /).first().innerText()).trim()
}

export async function openSection(page, name) {
  const toggle = page.getByRole('button', { name })
  const expanded = await toggle.getAttribute('aria-expanded')

  if (expanded !== 'true') {
    await toggle.click()
  }
}

export function bracketArticle(page, left, right) {
  return page.locator('article').filter({ hasText: left }).filter({ hasText: right })
}

export function thirdPlaceBlock(page) {
  return page
    .locator('div')
    .filter({ hasText: 'Partido por tercer puesto' })
    .filter({ has: page.getByRole('button', { name: 'Cargar resultado' }) })
    .last()
}

export function podiumCard(page, title) {
  return page.getByText(title, { exact: true }).locator('xpath=ancestor::article[1]')
}

export async function expectOrigins(scope, origins) {
  for (const [name, origin] of Object.entries(origins)) {
    await expect(scope).toContainText(name)
    await expect(scope).toContainText(origin)
  }
}

export async function expectStanding(page, name, { position, won, lost, status }) {
  const row = page.getByRole('row').filter({ hasText: name })
  const cells = row.getByRole('cell')

  await expect(cells.nth(0)).toHaveText(`${position}°`)
  await expect(cells.nth(3)).toHaveText(String(won))
  await expect(cells.nth(4)).toHaveText(String(lost))
  await expect(cells.nth(5)).toContainText(status)
}
