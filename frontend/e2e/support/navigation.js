import { loginAs } from './auth'
import { expect, isApiGet } from './diagnostics'
import { demoTournamentName, organizerCredentials } from './env'

function asList(body) {
  return Array.isArray(body?.data) ? body.data : []
}

/**
 * Login y detalle del torneo demo.
 * Con `clock`, el reloj virtual queda instalado después del login y antes
 * de abrir el torneo: los ciclos de 25s y 30s se pueden adelantar sin tocar
 * el login de Keycloak.
 */
export async function openDemoTournament(page, { clock = false } = {}) {
  const profile = await loginAs(page, organizerCredentials())

  if (clock) {
    await page.clock.install()
  }

  await page.getByRole('navigation').getByRole('link', { name: 'Torneos', exact: true }).click()

  const catalogResponse = page.waitForResponse(isApiGet('/playing-tables'))
  const competitionsResponse = page.waitForResponse(isApiGet('/competitions'))

  await page
    .getByRole('row')
    .filter({ has: page.getByText(demoTournamentName(), { exact: true }) })
    .getByRole('link', { name: 'Ver detalle del torneo' })
    .click()

  const catalogRes = await catalogResponse
  const competitionsRes = await competitionsResponse

  expect(catalogRes.status(), 'catálogo de mesas').toBe(200)
  expect(competitionsRes.status(), 'competencias del torneo').toBe(200)

  const tournamentId = new URL(page.url()).pathname.match(/\/tournaments\/(\d+)/)?.[1]

  expect(tournamentId, 'id del torneo en la ruta').toBeTruthy()

  return {
    profile,
    tournamentId,
    catalog: asList(await catalogRes.json()),
    competitions: asList(await competitionsRes.json()),
  }
}

/** Despliega el catálogo si el detalle lo dejó plegado. */
export async function openTournamentTablesCatalog(page) {
  const toggle = page.getByRole('button', { name: /Mesas del torneo/ })

  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click()
  }
}

/**
 * Primer grupo de singles o dobles. null si el demo no tiene ninguno.
 * `waitForStatus` solo con el módulo habilitado: si no, table-status no se llama.
 */
export async function openAllocatableGroup(page, competitions, { waitForStatus = false } = {}) {
  const candidates = competitions.filter(
    (competition) =>
      (competition.type === 'singles' || competition.type === 'doubles') && competition.format !== 'knockout_direct',
  )

  for (const competition of candidates) {
    const groupsResponse = page.waitForResponse(
      (response) => isApiGet('/groups')(response) && response.url().includes(`/competitions/${competition.id}/groups`),
    )

    await page
      .getByRole('row')
      .filter({ has: page.getByText(competition.name, { exact: true }) })
      .getByRole('link', { name: 'Gestionar competencia' })
      .click()

    const groupsRes = await groupsResponse
    expect(groupsRes.status(), 'grupos de la competencia').toBe(200)

    const groups = asList(await groupsRes.json())
    const group = [...groups].sort(
      (left, right) => (right.group_players?.length ?? 0) - (left.group_players?.length ?? 0),
    )[0]

    if (!group || (group.group_players?.length ?? 0) === 0) {
      await page.goBack()
      await expect(page.getByRole('heading', { name: 'Competencias' })).toBeVisible()
      continue
    }
    const link = page.locator(`a[href^="/groups/${group.id}?"]`).first()

    if (!(await link.isVisible())) {
      await page.getByRole('button', { name: /Fase de grupos/ }).click()
    }

    const statusResponse = waitForStatus ? page.waitForResponse(isApiGet('/table-status')) : null

    await link.click()
    await expect(page.getByRole('heading', { level: 1, name: group.name })).toBeVisible()

    return { competition, group, statusResponse }
  }

  return null
}

/** Vuelve al detalle del torneo demo con clics. La sesión ya está iniciada. */
export async function openDemoTournamentFromApp(page) {
  await page.getByRole('complementary').getByRole('link', { name: 'Torneos', exact: true }).click()

  await page
    .getByRole('row')
    .filter({ has: page.getByText(demoTournamentName(), { exact: true }) })
    .getByRole('link', { name: 'Ver detalle del torneo' })
    .click()

  await expect(page.getByRole('heading', { name: 'Competencias' })).toBeVisible()
}

/** Navegación interna: conserva el token en memoria. */
export async function spaGo(page, path) {
  await page.evaluate(async (next) => {
    const router = document.querySelector('#app')?.__vue_app__?.config?.globalProperties?.$router

    if (!router) {
      throw new Error('No se encontró el router de la aplicación.')
    }

    await router.push(next)
  }, path)
}
