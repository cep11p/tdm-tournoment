import { loginAs } from './support/auth'
import { requireData } from './support/data'
import { expect, isApiGet, test } from './support/diagnostics'
import { demoTournamentName, organizerCredentials } from './support/env'

/**
 * Mesas del torneo demo: catálogo, «Mesas en juego» y panel «Mesa del grupo».
 * Solo lectura: no crea, edita, traslada ni reporta fallas.
 *
 * El escenario del panel necesita un grupo jugando: sin él queda omitido (o
 * falla con E2E_REQUIRE_DATA=1); ver support/data.js.
 *
 * Los valores esperados salen de las respuestas de la API capturadas durante
 * la navegación, así la prueba no depende de cuántas mesas estén ocupadas en
 * el momento de ejecutarla.
 */

const STATUS_LABELS = { occupied: 'Ocupada', free: 'Libre', inactive: 'Fuera de servicio' }

const tableStatus = (table) => (table.group ? 'occupied' : table.active ? 'free' : 'inactive')

/** Login y detalle del torneo demo; devuelve el catálogo leído por la vista. */
async function openDemoTournament(page) {
  await loginAs(page, organizerCredentials())

  await page.getByRole('navigation').getByRole('link', { name: 'Torneos', exact: true }).click()

  const catalogResponse = page.waitForResponse(isApiGet('/playing-tables'))
  await page
    .getByRole('row')
    .filter({ has: page.getByText(demoTournamentName(), { exact: true }) })
    .getByRole('link', { name: 'Ver detalle del torneo' })
    .click()

  const response = await catalogResponse
  expect(response.status(), 'catálogo de mesas').toBe(200)

  return (await response.json()).data
}

/** Abre «Mesas en juego» desde el detalle; devuelve la vista general de la API. */
async function openTableAllocation(page) {
  const allocationResponse = page.waitForResponse(isApiGet('/table-allocation'))
  await page.getByRole('link', { name: 'Ver mesas en juego' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Mesas en juego' })).toBeVisible()

  const response = await allocationResponse
  expect(response.status(), 'vista general de mesas').toBe(200)

  return (await response.json()).data
}

test('las mesas del catálogo aparecen en «Mesas en juego» con su estado y contadores', async ({ page, diagnostics }) => {
  // 1-4. Login, torneo demo y catálogo.
  const catalog = await openDemoTournament(page)
  expect(catalog.length, 'el torneo demo debe tener mesas configuradas').toBeGreaterThan(0)

  const catalogNames = catalog.map((table) => table.display_name)
  await expect(page.getByTestId('catalog-table-name')).toHaveText(catalogNames)

  // 5-6. «Mesas en juego»: las mismas mesas, en el mismo orden.
  const overview = await openTableAllocation(page)
  expect(overview.tables.map((table) => table.id), 'la API devuelve las mismas mesas').toEqual(
    catalog.map((table) => table.id),
  )
  await expect(page.getByTestId('allocation-table-name')).toHaveText(catalogNames)

  // 7. Estado de cada tarjeta coherente con la API.
  const cards = page.getByTestId('allocation-table-card')

  for (const table of overview.tables) {
    const status = tableStatus(table)
    const card = cards.filter({
      has: page.getByTestId('allocation-table-name').getByText(table.display_name, { exact: true }),
    })

    await expect(card).toHaveAttribute('data-table-status', status)
    await expect(card.getByTestId('allocation-table-status')).toHaveText(STATUS_LABELS[status])

    if (table.group) {
      await expect(card.getByRole('link', { name: table.group.name, exact: true })).toBeVisible()
    }
  }

  // 8. Contadores del resumen.
  const queue = overview.queue ?? []
  const expectedCounters = {
    free: overview.tables.filter((table) => tableStatus(table) === 'free').length,
    occupied: overview.tables.filter((table) => tableStatus(table) === 'occupied').length,
    inactive: overview.tables.filter((table) => tableStatus(table) === 'inactive').length,
    waiting: queue.filter((item) => item.state !== 'blocked').length,
    blocked: queue.filter((item) => item.state === 'blocked').length,
  }

  for (const [key, value] of Object.entries(expectedCounters)) {
    await expect(
      page.getByTestId(`allocation-summary-${key}`).getByTestId('allocation-summary-value'),
      `contador ${key}`,
    ).toHaveText(String(value))
  }

  test.info().annotations.push({
    type: 'mesas',
    description: `libres=${expectedCounters.free} ocupadas=${expectedCounters.occupied} fuera de servicio=${expectedCounters.inactive}`,
  })

  // 9-10. Sin errores JavaScript ni respuestas HTTP fallidas.
  diagnostics.expectClean()
})

test('el panel «Mesa del grupo» muestra la mesa del grupo que está jugando', async ({ page, diagnostics }) => {
  await openDemoTournament(page)
  const overview = await openTableAllocation(page)

  const occupied = overview.tables.find((table) => table.group)
  requireData(occupied, 'el torneo demo no tiene ningún grupo jugando en este momento')

  const card = page
    .getByTestId('allocation-table-card')
    .filter({ has: page.getByTestId('allocation-table-name').getByText(occupied.display_name, { exact: true }) })

  const statusResponse = page.waitForResponse(isApiGet(`/groups/${occupied.group.id}/table-status`))
  await card.getByRole('link', { name: occupied.group.name, exact: true }).click()

  const response = await statusResponse
  expect(response.status(), 'estado de mesa del grupo').toBe(200)

  const panel = page.getByTestId('group-table-status')
  await expect(panel.getByRole('heading', { name: 'Mesa del grupo' })).toBeVisible()
  await expect(panel.getByTestId('group-table-status-table')).toHaveText(occupied.display_name)

  // La actualización manual también responde (usa los temporizadores del panel).
  const refreshResponse = page.waitForResponse(isApiGet(`/groups/${occupied.group.id}/table-status`))
  await panel.getByRole('button', { name: 'Actualizar estado de mesa' }).click()
  expect((await refreshResponse).status()).toBe(200)
  await expect(panel.getByTestId('group-table-status-table')).toHaveText(occupied.display_name)

  diagnostics.expectClean()
})
