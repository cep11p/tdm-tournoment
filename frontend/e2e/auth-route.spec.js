import { openDemoTournament } from './support/navigation'
import { organizerCredentials } from './support/env'
import { expect, test } from './support/diagnostics'

/**
 * AUTH-1. Recarga y acceso directo pasan por Keycloak real.
 * La sesión deja de vivir en memoria; la ruta tiene que volver con ella.
 */

function appOrigin() {
  return new URL(process.env.E2E_BASE_URL ?? 'http://localhost:5173').origin
}

async function expectSignedIn(page) {
  await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible({ timeout: 30_000 })
}

async function expectLocation(page, { pathname, search = {}, hash = '' }) {
  await expectSignedIn(page)
  await page.waitForFunction(
    ({ pathname, search, hash }) => {
      const url = new URL(window.location.href)

      if (url.pathname !== pathname || url.hash !== hash) {
        return false
      }

      for (const [key, value] of Object.entries(search)) {
        if (url.searchParams.get(key) !== value) {
          return false
        }
      }

      const here = url.pathname + url.search + url.hash
      const route = document.querySelector('#app')?.__vue_app__?.config?.globalProperties?.$router
        ?.currentRoute?.value?.fullPath

      return history.state?.current === here && route === here
    },
    { pathname, search, hash },
    { timeout: 15_000 },
  )

  expect(new URL(page.url()).origin).toBe(appOrigin())
}

async function expectNoPersistedTokens(page) {
  const leaked = await page.evaluate(() => {
    const rows = []

    for (const store of [localStorage, sessionStorage]) {
      for (let index = 0; index < store.length; index += 1) {
        const key = store.key(index)
        rows.push(`${key}=${store.getItem(key) ?? ''}`)
      }
    }

    return rows.filter((row) => /access_token|refresh_token|id_token|eyJ[A-Za-z0-9_-]{20,}/.test(row))
  })

  expect(leaked, 'sin tokens en el storage del navegador').toEqual([])
}

function watchAuthRedirects(page) {
  const redirects = []

  page.on('request', (request) => {
    if (!request.url().includes('/protocol/openid-connect/auth')) {
      return
    }

    redirects.push(new URL(request.url()).searchParams.get('redirect_uri'))
  })

  return redirects
}

test('F5 y acceso directo con sesión conservan path, query y hash', async ({ page, diagnostics }) => {
  test.setTimeout(120_000)

  const { tournamentId } = await openDemoTournament(page)
  const pathname = `/tournaments/${tournamentId}`
  const target = `${pathname}?code=mesa-12&next=https://evil.example/phish#ronda`
  const redirects = watchAuthRedirects(page)

  await page.goto(target)
  await expectLocation(page, {
    pathname,
    search: { code: 'mesa-12', next: 'https://evil.example/phish' },
    hash: '#ronda',
  })
  await page.waitForLoadState('networkidle')

  const redirect = new URL(redirects.at(-1))

  expect(redirect.origin, 'el ida y vuelta no sale de la aplicación').toBe(appOrigin())
  expect(redirect.pathname).toBe(pathname)
  expect(redirect.searchParams.get('code')).toBe('mesa-12')
  expect(redirect.searchParams.get('next')).toBe('https://evil.example/phish')
  expect(redirect.hostname).not.toBe('evil.example')

  await page.reload()
  await expectLocation(page, {
    pathname,
    search: { code: 'mesa-12', next: 'https://evil.example/phish' },
    hash: '#ronda',
  })
  await expectNoPersistedTokens(page)
  diagnostics.expectClean()
})

test('el acceso directo sin sesión vuelve a la misma ruta después del login', async ({ page, diagnostics }) => {
  test.setTimeout(120_000)

  const { tournamentId } = await openDemoTournament(page)
  const pathname = `/tournaments/${tournamentId}`
  const target = `${pathname}?code=mesa-12#ronda`
  const { username, password } = organizerCredentials()

  await page.getByRole('button', { name: 'Cerrar sesión' }).click()
  await page.locator('#username').waitFor({ timeout: 30_000 })
  await page.goto(target)
  await page.locator('#username').fill(username)
  await page.locator('#password').fill(password)
  await page.locator('#password').press('Enter')

  await expectLocation(page, { pathname, search: { code: 'mesa-12' }, hash: '#ronda' })
  expect(new URL(page.url()).hostname).not.toBe('evil.example')
  await expectNoPersistedTokens(page)
  diagnostics.expectClean()
})

test('una ruta sin permiso sigue en acceso denegado', async ({ page, diagnostics }) => {
  test.setTimeout(90_000)

  await openDemoTournament(page)
  await page.goto('/audit-logs')
  await expectSignedIn(page)
  await expect(page).toHaveURL(/\/forbidden(?:\?|$)/)
  await expect(page.getByRole('heading', { name: 'Acceso denegado' })).toBeVisible()
  expect(new URL(page.url()).origin).toBe(appOrigin())
  diagnostics.expectClean()
})

test('la capacidad de mesas sigue decidiendo el acceso directo', async ({ page, diagnostics }) => {
  test.setTimeout(90_000)

  const { profile, tournamentId } = await openDemoTournament(page)
  const enabled = profile?.capabilities?.table_allocation_enabled

  expect(typeof enabled).toBe('boolean')
  await page.goto(`/tournaments/${tournamentId}/table-allocation`)
  await expectSignedIn(page)

  if (enabled) {
    await expect(page).toHaveURL(new RegExp(`/tournaments/${tournamentId}/table-allocation$`))
    await expect(page.getByRole('heading', { name: 'Mesas en juego' })).toBeVisible()
  } else {
    await expect(page).toHaveURL(new RegExp(`/tournaments/${tournamentId}$`))
    await expect(page.getByRole('heading', { name: 'Mesas en juego' })).toHaveCount(0)
  }

  expect(new URL(page.url()).origin).toBe(appOrigin())
  diagnostics.expectClean()
})

test('el logout vuelve al origen y no entra en bucle', async ({ page, diagnostics }) => {
  test.setTimeout(90_000)

  const { tournamentId } = await openDemoTournament(page)
  const redirects = watchAuthRedirects(page)

  await page.getByRole('button', { name: 'Cerrar sesión' }).click()
  await page.locator('#username').waitFor({ timeout: 30_000 })

  expect(redirects.length, 'un solo challenge después del logout').toBeLessThanOrEqual(2)
  expect(redirects.length).toBeGreaterThan(0)

  const redirect = new URL(redirects.at(-1))

  expect(redirect.origin).toBe(appOrigin())
  expect(redirect.pathname).toBe('/')
  expect(redirect.search).toBe('')
  expect(page.url()).not.toContain(`/tournaments/${tournamentId}`)
  diagnostics.expectClean()
})
