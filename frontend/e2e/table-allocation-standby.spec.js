import { loginAs } from './support/auth'
import { requireData } from './support/data'
import { expect, isApiGet, test } from './support/diagnostics'
import { expectedTableAllocation, requireCapability } from './support/mode'
import {
  openAllocatableGroup,
  openDemoTournament,
  openDemoTournamentFromApp,
  openTournamentTablesCatalog,
  spaGo,
} from './support/navigation'
import { organizerCredentials } from './support/env'
import { trackApiRequests } from './support/traffic'

/**
 * Standby de asignación de mesas. La capacidad sale de GET /me.
 * E2E_EXPECT_TABLE_ALLOCATION=true|false falla si /me no coincide.
 * El escenario del otro modo queda omitido (anotación `modo`).
 *
 * Reloj virtual solo después del login: Keycloak programa el vencimiento
 * del token con setTimeout real y updateToken no espera timers si el token
 * sigue vigente. 32s cubren los ciclos de 25s y 30s sin llegar al segundo.
 * page.reload() no usa el reloj. La sesión sobrevive a la recarga. La ruta
 * se afirma en auth-route.spec.js; acá se miran la sesión y el tráfico.
 */

const POLL_WINDOW_MS = 32_000

const GROUP_STATE_LABELS = {
  playing: 'Jugando',
  waiting: 'Esperando mesa',
  blocked: 'Esperando: jugadores ocupados',
  not_ready: 'Todavía no puede recibir mesa',
  finished: 'Grupo finalizado',
}

const allocationGets = (traffic, fragment) =>
  traffic.allocation().filter((hit) => hit.method === 'GET' && hit.path.includes(fragment))

// El resumen del grupo se pinta antes de que terminen sus GET. networkidle
// no vuelve a esperar en una navegación del cliente.
function trackPendingApi(page) {
  let pending = 0
  const isApi = (request) => request.url().includes('/api/v1/')

  page.on('request', (request) => {
    if (isApi(request)) pending += 1
  })
  page.on('requestfinished', (request) => {
    if (isApi(request)) pending -= 1
  })
  page.on('requestfailed', (request) => {
    if (isApi(request)) pending -= 1
  })

  return () => pending
}

async function waitForGroupSettled(page, pending) {
  // El título con la competencia llega cuando su GET terminó. El texto
  // "Cargando…" puede haber pasado antes de mirar.
  await expect(page.getByRole('heading', { level: 1, name: / - / })).toBeVisible()
  await expect(page.getByText(/Cargando (jugadores|parejas|equipos) del grupo/)).toBeHidden()
  await expect.poll(pending).toBe(0)
}

async function elapsePollWindow(page) {
  await page.clock.fastForward(POLL_WINDOW_MS)
  // Tiempo real del proceso, no de la página: el reloj virtual congelaría waitForTimeout.
  await new Promise((resolve) => setTimeout(resolve, 1_500))
}

async function expectSignedIn(page) {
  await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible({ timeout: 30_000 })
}

async function expectNoVisibleFailure(page) {
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByText('404', { exact: true })).toHaveCount(0)
}

test('GET /me informa la capacidad de asignación', async ({ page, diagnostics }) => {
  const traffic = trackApiRequests(page)
  const profile = await loginAs(page, organizerCredentials())
  const actual = profile?.capabilities?.table_allocation_enabled
  const expected = expectedTableAllocation()

  expect(profile?.id, 'sesión con perfil').toBeTruthy()
  expect(typeof actual, 'table_allocation_enabled es booleano').toBe('boolean')
  await expect(page.getByText(/No se pudo cargar tu perfil|No se pudo conectar con Keycloak/)).toHaveCount(0)

  if (expected !== null) {
    expect(actual, 'la capacidad efectiva coincide con el modo exigido').toBe(expected)
  }

  test.info().annotations.push({ type: 'capacidad', description: String(actual) })
  expect(traffic.allocation(), 'el login no consulta la asignación').toEqual([])
  diagnostics.expectClean()
})

test('deshabilitado: el detalle del torneo no ofrece ni consulta la asignación', async ({ page, diagnostics }) => {
  const traffic = trackApiRequests(page)
  const { profile, catalog } = await openDemoTournament(page, { clock: true })
  requireCapability(profile, false)

  expect(catalog.length, 'el torneo demo debe tener mesas configuradas').toBeGreaterThan(0)
  await expect(page.getByRole('heading', { name: 'Competencias' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Mesas del torneo' })).toBeVisible()
  await openTournamentTablesCatalog(page)
  await expect(page.getByTestId('catalog-table-name').first()).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ver mesas en juego' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Ir a Mesas en juego' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Pausar' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Reanudar' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Recalcular' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Reportar falla/ })).toHaveCount(0)

  await elapsePollWindow(page)
  expect(traffic.allocation(), 'sin polling ni otras llamadas de asignación').toEqual([])
  await expectNoVisibleFailure(page)
  diagnostics.expectClean()
})

test('deshabilitado: el acceso directo dentro de la sesión vuelve al detalle', async ({ page, diagnostics }) => {
  const traffic = trackApiRequests(page)
  const { profile, tournamentId } = await openDemoTournament(page)
  requireCapability(profile, false)

  await spaGo(page, `/tournaments/${tournamentId}/table-allocation`)

  await expect(page).toHaveURL(new RegExp(`/tournaments/${tournamentId}$`))
  await expect(page.getByRole('heading', { name: 'Mesas en juego' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Mesas del torneo' })).toBeVisible()
  expect(traffic.allocation(), 'el guard no llega a consultar el tablero').toEqual([])
  await expectNoVisibleFailure(page)
  diagnostics.expectClean()
})

test('deshabilitado: una carga completa de la ruta de asignación no consulta el tablero', async ({ page, diagnostics }) => {
  test.setTimeout(90_000)
  const traffic = trackApiRequests(page)
  const { profile, tournamentId } = await openDemoTournament(page)
  requireCapability(profile, false)

  const hops = []
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) {
      hops.push(new URL(frame.url()).pathname)
    }
  })

  await page.goto(`/tournaments/${tournamentId}/table-allocation`)
  await expectSignedIn(page)

  // La ruta la afirma auth-route.spec.js. Acá solo se mira sesión, bucle y tráfico.
  expect(hops.length, 'sin bucle de navegación').toBeLessThan(8)
  expect(traffic.allocation()).toEqual([])
  await expectNoVisibleFailure(page)
  diagnostics.expectClean()
})

test('deshabilitado: recargar conserva la sesión y no consulta la asignación', async ({ page, diagnostics }) => {
  test.setTimeout(120_000)
  const traffic = trackApiRequests(page)
  const pending = trackPendingApi(page)
  const opened = await openDemoTournament(page)
  requireCapability(opened.profile, false)

  expect(new URL(page.url()).pathname.startsWith('/tournaments/')).toBe(true)
  await expect(page.getByRole('heading', { name: 'Competencias' })).toBeVisible()
  await expect.poll(pending).toBe(0)
  await page.reload()
  await expectSignedIn(page)
  await expect(page.getByRole('heading', { name: 'Competencias' })).toBeVisible()
  await expect.poll(pending).toBe(0)

  // La ruta la afirma auth-route.spec.js. Se vuelve a entrar con clics
  // para comprobar la sesión del grupo.
  await openDemoTournamentFromApp(page)
  const group = await openAllocatableGroup(page, opened.competitions)
  requireData(group, 'el torneo demo no tiene un grupo de singles o dobles con participantes')

  await waitForGroupSettled(page, pending)
  await page.reload()
  await expectSignedIn(page)
  await waitForGroupSettled(page, pending)

  await page.goto(`/tournaments/${opened.tournamentId}/table-allocation`)
  await expectSignedIn(page)
  await expect(page.getByRole('heading', { name: 'Competencias' })).toBeVisible()
  await expect.poll(pending).toBe(0)
  await page.reload()
  await expectSignedIn(page)
  await expect(page.getByRole('heading', { name: 'Competencias' })).toBeVisible()
  await expect.poll(pending).toBe(0)
  expect(traffic.allocation(), 'las recargas no consultan la asignación').toEqual([])
  await expectNoVisibleFailure(page)
  diagnostics.expectClean()
})

test('deshabilitado: el detalle del grupo conserva lo deportivo y no monta el motor', async ({ page, diagnostics }) => {
  const traffic = trackApiRequests(page)
  const { profile, competitions } = await openDemoTournament(page, { clock: true })
  requireCapability(profile, false)

  const opened = await openAllocatableGroup(page, competitions)
  requireData(opened, 'el torneo demo no tiene un grupo de singles o dobles con participantes')

  await expect(page.getByText(/\d+ (jugador|jugadores|pareja|parejas|equipo|equipos)/).first()).toBeVisible()
  await expect(page.getByText(/^(Partidos|Enfrentamientos)$/).first()).toBeVisible()
  await expect(page.getByTestId('group-table-status')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Mesa del grupo' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Trasladar a otra mesa' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Habilitar sin acreditación completa' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Revocar habilitación' })).toHaveCount(0)
  await expect(page.getByText('Esperando mesa', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Todavía no puede recibir mesa', { exact: true })).toHaveCount(0)

  await elapsePollWindow(page)
  expect(traffic.allocation()).toEqual([])
  await expectNoVisibleFailure(page)
  diagnostics.expectClean()
})

test('habilitado: el tablero coincide con la API y hace polling', async ({ page, diagnostics }) => {
  const traffic = trackApiRequests(page)
  const { profile, catalog } = await openDemoTournament(page, { clock: true })
  requireCapability(profile, true)

  expect(catalog.length).toBeGreaterThan(0)
  await expect(page.getByRole('link', { name: 'Ver mesas en juego' })).toBeVisible()

  const allocationResponse = page.waitForResponse(isApiGet('/table-allocation'))
  await page.getByRole('link', { name: 'Ver mesas en juego' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Mesas en juego' })).toBeVisible()

  const response = await allocationResponse
  expect(response.status()).toBe(200)
  const overview = (await response.json()).data
  const names = overview.tables.map((table) => table.display_name)

  expect(overview.tables.map((table) => table.id)).toEqual(catalog.map((table) => table.id))
  await expect(page.getByTestId('allocation-table-name')).toHaveText(names)
  expect(allocationGets(traffic, '/table-allocation'), 'una sola lectura inicial').toHaveLength(1)

  await page.clock.fastForward(POLL_WINDOW_MS)
  await expect
    .poll(() => allocationGets(traffic, '/table-allocation').length, { timeout: 10_000 })
    .toBe(2)

  diagnostics.expectClean()
})

test('habilitado: el panel del grupo refleja table-status y hace polling', async ({ page, diagnostics }) => {
  const traffic = trackApiRequests(page)
  const { profile, competitions } = await openDemoTournament(page, { clock: true })
  requireCapability(profile, true)

  const opened = await openAllocatableGroup(page, competitions, { waitForStatus: true })
  requireData(opened, 'el torneo demo no tiene un grupo de singles o dobles con participantes')

  const response = await opened.statusResponse
  expect(response.status(), 'estado de mesa del grupo').toBe(200)
  const status = (await response.json()).data
  const panel = page.getByTestId('group-table-status')

  await expect(panel.getByRole('heading', { name: 'Mesa del grupo' })).toBeVisible()
  await expect(panel.getByText(GROUP_STATE_LABELS[status.state] ?? 'Sin información de mesa', { exact: true })).toBeVisible()

  if (status.playing_table?.display_name) {
    await expect(panel.getByTestId('group-table-status-table')).toHaveText(status.playing_table.display_name)
  }

  await expect(page.getByText(/\d+ (jugador|jugadores|pareja|parejas|equipo|equipos)/).first()).toBeVisible()
  await expect(page.getByText(/^(Partidos|Enfrentamientos)$/).first()).toBeVisible()
  expect(allocationGets(traffic, '/table-status'), 'una sola lectura inicial').toHaveLength(1)

  await page.clock.fastForward(POLL_WINDOW_MS)
  await expect.poll(() => allocationGets(traffic, '/table-status').length, { timeout: 10_000 }).toBe(2)

  diagnostics.expectClean()
})

test('habilitado: el acceso directo y la recarga mantienen la sesión', async ({ page, diagnostics }) => {
  test.setTimeout(120_000)
  const traffic = trackApiRequests(page)
  const { profile, tournamentId } = await openDemoTournament(page)
  requireCapability(profile, true)

  const allocationResponse = page.waitForResponse(isApiGet('/table-allocation'))
  await spaGo(page, `/tournaments/${tournamentId}/table-allocation`)
  await expect(page.getByRole('heading', { level: 1, name: 'Mesas en juego' })).toBeVisible()
  expect((await allocationResponse).status()).toBe(200)
  expect(allocationGets(traffic, '/table-allocation'), 'sin lectura duplicada al entrar').toHaveLength(1)

  await spaGo(page, `/tournaments/${tournamentId}`)
  await expect(page.getByRole('heading', { name: 'Mesas del torneo' })).toBeVisible()
  await spaGo(page, `/tournaments/${tournamentId}/table-allocation`)
  await expect(page.getByRole('heading', { level: 1, name: 'Mesas en juego' })).toBeVisible()
  await expect
    .poll(() => allocationGets(traffic, '/table-allocation').length)
    .toBe(2)
  await page.waitForLoadState('networkidle')

  await page.reload()
  await expectSignedIn(page)
  await expectNoVisibleFailure(page)
  diagnostics.expectClean()
})
