import { loginAs } from '../../e2e/support/auth.js'
import { organizerCredentials } from '../support/env.js'
import { expect, test } from '../support/fixture.js'
import { listTournaments, resetDatabase } from '../support/reset.js'

const CREATED = 'E2E Humo'

async function openTournaments(page) {
  await page.goto('/tournaments')

  const username = page.locator('#username')
  const session = page.getByRole('button', { name: 'Cerrar sesión' })

  await username.or(session).first().waitFor({ timeout: 45_000 })

  if (await username.isVisible()) {
    await loginAs(page, organizerCredentials())
    await page.getByRole('navigation').getByRole('link', { name: 'Torneos', exact: true }).click()
  }

  await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()
}

test('alta de un torneo y desaparición tras el reset', async ({ page, diagnostics }) => {
  test.setTimeout(360_000)

  await test.step('login como organizer y /me sin asignación de mesas', async () => {
    const profile = await loginAs(page, organizerCredentials())
    expect(profile?.capabilities?.table_allocation_enabled).toBe(false)
  })

  await test.step('el listado muestra el torneo demo', async () => {
    await page.getByRole('navigation').getByRole('link', { name: 'Torneos', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()
    await expect(page.getByRole('row').getByText('Torneo Demo TDM', { exact: true })).toBeVisible()
  })

  await test.step('crear un torneo desde el listado', async () => {
    await page.getByRole('button', { name: 'Nuevo torneo' }).click()

    const dialog = page.getByRole('dialog', { name: 'Nuevo torneo' })
    await dialog.locator('#tournament-name').fill(CREATED)
    await dialog.locator('#tournament-location').fill('Sede E2E')
    await dialog.locator('#tournament-start-date').fill('2026-12-10')

    const created = page.waitForResponse((response) => {
      if (response.request().method() !== 'POST') {
        return false
      }

      try {
        return new URL(response.url()).pathname === '/api/v1/tournaments'
      } catch {
        return false
      }
    })

    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click()

    const response = await created
    expect(response.status()).toBe(201)
    expect(new URL(response.url()).port).toBe('8081')
    await expect(page.getByText('Torneo creado correctamente.')).toBeVisible()
    await expect(page.getByRole('row').getByText(CREATED, { exact: true })).toBeVisible()
  })

  await test.step('el torneo queda en tdm_e2e', async () => {
    const catalog = await listTournaments()
    expect(catalog.database).toBe('tdm_e2e')
    expect(catalog.names).toContain(CREATED)
    expect(catalog.names).toContain('Torneo Demo TDM')
  })

  await test.step('el reset posterior lo elimina y conserva el demo', async () => {
    await resetDatabase()
    await openTournaments(page)
    await expect(page.getByText(CREATED)).toHaveCount(0)
    await expect(page.getByRole('row').getByText('Torneo Demo TDM', { exact: true })).toBeVisible()

    const catalog = await listTournaments()
    expect(catalog.database).toBe('tdm_e2e')
    expect(catalog.names).not.toContain(CREATED)
    expect(catalog.names).toContain('Torneo Demo TDM')
  })

  diagnostics.expectClean()
})
