import { expect, test } from '@playwright/test'

import { openDemoTournament } from './support/navigation'

/**
 * AUTH-1. Solo la ruta. La sesión y el guard de la SPA están en
 * table-allocation-standby.spec.js y no deben marcarse como fallo esperado.
 *
 * Hoy falla. Cuando reload y goto conserven la ruta, la prueba pasa y la
 * corrida queda en rojo: hay que quitar test.fail().
 */
test('AUTH-1: reload y goto conservan la ruta del torneo', async ({ page }) => {
  test.setTimeout(90_000)

  const { tournamentId } = await openDemoTournament(page)
  const path = `/tournaments/${tournamentId}`

  await page.waitForLoadState('networkidle')
  test.fail(true, 'AUTH-1 pendiente')

  // El botón solo espera a que termine el ida y vuelta de Keycloak.
  // La sesión se afirma en las pruebas de standby, no acá.
  const backInApp = page.getByRole('button', { name: 'Cerrar sesión' })

  await page.reload()
  await backInApp.waitFor({ timeout: 30_000 })
  expect.soft(new URL(page.url()).pathname, 'page.reload()').toBe(path)

  await page.goto(path)
  await backInApp.waitFor({ timeout: 30_000 })
  expect.soft(new URL(page.url()).pathname, 'page.goto()').toBe(path)
})
