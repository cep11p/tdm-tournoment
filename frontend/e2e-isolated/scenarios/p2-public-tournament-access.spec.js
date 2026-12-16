import { expect, test } from '../support/fixture.js'
import { apiRequest } from '../support/apiSession.js'
import { openTournamentByName } from '../support/navigation.js'
import { loginAsRole } from '../support/roleAuth.js'
import { DEFAULT_LOCATION, executionDate, openSection } from '../support/ui.js'

test.use({ video: 'off' })

const PUBLISHED = 'P2 Consulta pública'
const HIDDEN = 'P2 Sin publicar'
const UNAVAILABLE = 'Este torneo no está disponible para consulta pública.'

test('P2: acceso público al torneo', async ({ page, browser }) => {
  await loginAsRole(page, 'organizer')

  const published = await apiRequest(page, {
    method: 'POST',
    path: '/tournaments',
    expectedStatus: 201,
    data: {
      name: PUBLISHED,
      location: DEFAULT_LOCATION,
      start_date: executionDate(),
    },
  })
  const hidden = await apiRequest(page, {
    method: 'POST',
    path: '/tournaments',
    expectedStatus: 201,
    data: {
      name: HIDDEN,
      location: DEFAULT_LOCATION,
      start_date: executionDate(),
    },
  })

  const tournamentId = published.body.data.id
  const publicId = published.body.data.public_id
  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${tournamentId}/publish`,
    expectedStatus: 200,
  })

  const anonymous = await browser.newContext({
    baseURL: process.env.E2E_BASE_URL,
  })
  const visitor = await anonymous.newPage()
  const observed = []

  visitor.on('request', (request) => {
    const url = request.url()

    if (/8180|\/realms\/|openid-connect|\/api\/v1\//.test(url)) {
      observed.push({
        url,
        authorization: request.headers().authorization ?? '',
      })
    }
  })

  const assertAnonymousReads = () => {
    expect(observed.some((entry) => /\/realms\/|openid-connect|\/api\/v1\/me/.test(entry.url))).toBe(false)
    expect(observed.length).toBeGreaterThan(0)

    for (const entry of observed) {
      expect(entry.url).toContain('/api/v1/public/')
      expect(entry.authorization).toBe('')
    }
  }

  await visitor.goto(`/p/${publicId}`)
  await expect(visitor.getByRole('heading', { name: PUBLISHED, exact: true })).toBeVisible()
  await expect(visitor.getByText(DEFAULT_LOCATION)).toBeVisible()
  await expect(visitor.getByText('Próximamente', { exact: true })).toBeVisible()
  await expect(visitor.getByText('Borrador', { exact: true })).toHaveCount(0)
  await visitor.getByRole('button', { name: 'Más opciones' }).click()
  await expect(visitor.getByRole('link', { name: 'Administración' })).toBeVisible()
  await expect(visitor.getByRole('button', { name: 'Cerrar sesión' })).toHaveCount(0)
  assertAnonymousReads()

  await visitor.reload()
  await expect(visitor.getByRole('heading', { name: PUBLISHED, exact: true })).toBeVisible()
  assertAnonymousReads()

  await visitor.goto(`/p/${hidden.body.data.public_id}`)
  await expect(visitor.getByText(UNAVAILABLE)).toBeVisible()
  await expect(visitor.getByRole('heading', { name: HIDDEN, exact: true })).toHaveCount(0)

  await visitor.goto('/p/no-es-uuid')
  await expect(visitor.getByText(UNAVAILABLE)).toBeVisible()

  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${tournamentId}/unpublish`,
    expectedStatus: 200,
  })
  await visitor.goto(`/p/${publicId}`)
  await expect(visitor.getByText(UNAVAILABLE)).toBeVisible()
  await expect(visitor.getByRole('heading', { name: PUBLISHED, exact: true })).toHaveCount(0)

  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${tournamentId}/publish`,
    expectedStatus: 200,
  })
  await visitor.reload()
  await expect(visitor.getByRole('heading', { name: PUBLISHED, exact: true })).toBeVisible()
  assertAnonymousReads()

  await visitor.getByRole('button', { name: 'Más opciones' }).click()
  await visitor.getByRole('link', { name: 'Administración' }).click()
  await visitor.locator('#username').waitFor({ timeout: 30_000 })
  await anonymous.close()

  await page.goto('/tournaments')
  await openTournamentByName(page, PUBLISHED)
  await openSection(page, /Portal público/)
  await page.getByRole('link', { name: 'Ver información pública' }).click()
  await expect(page.getByRole('heading', { name: 'Competencias', exact: true })).toBeVisible()
  await expect(page.getByText('Todavía no hay competencias públicas para consultar.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Más opciones' }).click()
  await page.getByRole('link', { name: 'Administración' }).click()
  await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('heading', { name: PUBLISHED, exact: true })).toBeVisible()
  await page.goForward()
  await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()

  await page.goto(`/tournaments/${tournamentId}`)
  await expect(page.getByRole('heading', { name: PUBLISHED, exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: PUBLISHED, exact: true })).toBeVisible()
})
