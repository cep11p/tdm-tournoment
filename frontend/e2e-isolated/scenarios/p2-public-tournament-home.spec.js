import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { expect, test } from '../support/fixture.js'
import { apiRequest } from '../support/apiSession.js'
import { loginAsRole } from '../support/roleAuth.js'
import { DEFAULT_LOCATION, executionDate } from '../support/ui.js'

test.use({ video: 'off' })

const REVIEW_DIR = process.env.PUB002_REVIEW_DIR || join(homedir(), 'tdm-review', 'pub-002-ui')
const TOURNAMENT = 'Copa Pública de Prueba con un nombre bastante largo para el celular'
const EMPTY_TOURNAMENT = 'Copa sin competencias públicas'
const LONG_SINGLES = 'Primera categoría singles de verano con nombre extenso para revisar el salto de línea'
const TOKEN_SINGLES = `Singles${'M'.repeat(48)}`
const DOUBLES = 'Dobles libres del mediodía'
const PENDING_GROUPS = 'Grupos armados sin partidos y con un nombre largo para el salto de línea'
const LIVE_GROUPS = 'Fase de grupos que ya tiene partidos'
const DIRECT_READY = 'Eliminatoria directa con inscriptos suficientes'
const DIRECT_DONE = 'Eliminatoria directa ya finalizada'
const IN_PROGRESS_TOURNAMENT = 'Copa pública en curso'
const FINISHED_TOURNAMENT = 'Copa pública finalizada'
const CLUB_TOURNAMENT = 'Copa de invierno'
const CLUB_SINGLES = 'Singles primera'
const CLUB_DOUBLES = 'Dobles libre'
const TEAM = 'Equipos que no deben verse'
const PLAYER = 'OcultoUno'
const UNAVAILABLE = 'Este torneo no está disponible para consulta pública.'

const VIEWPORTS = [
  { name: '360x800', width: 360, height: 800 },
  { name: '390x844', width: 390, height: 844 },
  { name: '430x932', width: 430, height: 932 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1920x1080', width: 1920, height: 1080 },
]

function addDays(iso, days) {
  const date = new Date(`${iso}T12:00:00-03:00`)
  date.setDate(date.getDate() + days)

  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

async function shot(page, name) {
  await page.screenshot({ path: join(REVIEW_DIR, `${name}.png`), fullPage: true })
}

async function assertNoHorizontalOverflow(page) {
  const report = await page.evaluate(() => {
    const width = window.innerWidth
    const offenders = []

    for (const el of document.body.querySelectorAll('*')) {
      const rect = el.getBoundingClientRect()

      if (rect.width === 0 && rect.height === 0) {
        continue
      }

      if (rect.right > width + 1 || rect.left < -1) {
        offenders.push(`${el.tagName}.${String(el.className).slice(0, 80)}`)

        if (offenders.length >= 6) {
          break
        }
      }
    }

    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      offenders,
    }
  })

  expect(report.scrollWidth, report.offenders.join(' | ')).toBeLessThanOrEqual(report.clientWidth + 1)
  expect(report.offenders, report.offenders.join(' | ')).toEqual([])
}

async function ensureLight(page) {
  const toLight = page.getByRole('button', { name: 'Activar modo claro', exact: true })

  if (await toLight.isVisible()) {
    await toLight.click()
  }
}

async function captureMatrix(page, prefix, assertLayout) {
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    await ensureLight(page)

    if (assertLayout) {
      await assertLayout(viewport)
    }

    await assertNoHorizontalOverflow(page)
    await shot(page, `${viewport.name}-light-${prefix}`)
    await page.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
    await assertNoHorizontalOverflow(page)
    await shot(page, `${viewport.name}-dark-${prefix}`)
    await page.getByRole('button', { name: 'Activar modo claro', exact: true }).click()
  }
}

async function openPublic(page, path) {
  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto(path)
}

test('P2: pantalla principal pública', async ({ page, browser }) => {
  await mkdir(REVIEW_DIR, { recursive: true })
  await loginAsRole(page, 'organizer')

  const start = executionDate()
  const created = await apiRequest(page, {
    method: 'POST',
    path: '/tournaments',
    expectedStatus: 201,
    data: {
      name: TOURNAMENT,
      location: `${DEFAULT_LOCATION}, sede principal del club de tenis de mesa`,
      start_date: start,
      end_date: addDays(start, 2),
    },
  })
  const empty = await apiRequest(page, {
    method: 'POST',
    path: '/tournaments',
    expectedStatus: 201,
    data: {
      name: EMPTY_TOURNAMENT,
      location: DEFAULT_LOCATION,
      start_date: start,
    },
  })
  const inProgress = await apiRequest(page, {
    method: 'POST',
    path: '/tournaments',
    expectedStatus: 201,
    data: {
      name: IN_PROGRESS_TOURNAMENT,
      location: DEFAULT_LOCATION,
      start_date: start,
      end_date: addDays(start, 2),
      status: 'in_progress',
    },
  })
  const finished = await apiRequest(page, {
    method: 'POST',
    path: '/tournaments',
    expectedStatus: 201,
    data: {
      name: FINISHED_TOURNAMENT,
      location: DEFAULT_LOCATION,
      start_date: start,
      end_date: addDays(start, 1),
    },
  })
  const tournamentId = created.body.data.id
  const publicId = created.body.data.public_id
  const emptyPublicId = empty.body.data.public_id
  const categories = await apiRequest(page, { path: '/categories', expectedStatus: 200 })
  const categoryId = categories.body.data[0]?.id
  const formats = await apiRequest(page, { path: '/team-tie-formats', expectedStatus: 200 })
  const formatId = formats.body.data[0]?.id

  expect(categoryId).toBeTruthy()
  expect(formatId).toBeTruthy()

  const competitionPayload = (name, type, extra = {}) => ({
    name,
    category_id: categoryId,
    type,
    format: 'groups_knockout',
    points_per_set: 11,
    qualified_per_group: 2,
    group_stage_best_of: 5,
    knockout_stage_best_of: 5,
    semifinal_best_of: 5,
    final_best_of: 5,
    third_place_mode: 'shared',
    ...extra,
  })

  const createCompetition = async (name, type, extra) => {
    const response = await apiRequest(page, {
      method: 'POST',
      path: `/tournaments/${tournamentId}/competitions`,
      expectedStatus: 201,
      data: competitionPayload(name, type, extra),
    })

    return response.body.data.id
  }

  const singlesId = await createCompetition(LONG_SINGLES, 'singles')
  const tokenId = await createCompetition(TOKEN_SINGLES, 'singles')
  const doublesId = await createCompetition(DOUBLES, 'doubles')
  const pendingGroupsId = await createCompetition(PENDING_GROUPS, 'singles')
  const liveGroupsId = await createCompetition(LIVE_GROUPS, 'singles')
  const directReadyId = await createCompetition(DIRECT_READY, 'singles', {
    format: 'knockout_direct',
    final_best_of: 1,
    third_place_mode: 'shared',
  })
  const directDoneId = await createCompetition(DIRECT_DONE, 'singles', {
    format: 'knockout_direct',
    final_best_of: 1,
    third_place_mode: 'shared',
  })
  await createCompetition(TEAM, 'team', { team_size: 2, team_tie_format_id: formatId })
  const inProgressCompetition = await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${inProgress.body.data.id}/competitions`,
    expectedStatus: 201,
    data: competitionPayload('Singles del torneo en curso', 'singles'),
  })
  const finishedCompetition = await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${finished.body.data.id}/competitions`,
    expectedStatus: 201,
    data: competitionPayload('Singles sin uso del torneo cerrado', 'singles'),
  })

  const playerIds = []

  for (let index = 1; index <= 13; index += 1) {
    const response = await apiRequest(page, {
      method: 'POST',
      path: '/players',
      expectedStatus: 201,
      data: { first_name: PLAYER, last_name: `Publico${index}` },
    })
    playerIds.push(response.body.data.id)
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${singlesId}/registrations`,
    expectedStatus: 201,
    data: { player_id: playerIds[0] },
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${singlesId}/registrations`,
    expectedStatus: 201,
    data: { player_id: playerIds[1] },
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${tokenId}/registrations`,
    expectedStatus: 201,
    data: { player_id: playerIds[2] },
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${doublesId}/registrations`,
    expectedStatus: 201,
    data: { player_ids: [playerIds[3], playerIds[4]] },
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${pendingGroupsId}/groups`,
    expectedStatus: 201,
    data: { name: 'Grupo A' },
  })

  for (const playerId of playerIds.slice(5, 9)) {
    await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${liveGroupsId}/registrations`,
      expectedStatus: 201,
      data: { player_id: playerId },
    })
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${liveGroupsId}/groups/random-generate`,
    expectedStatus: 201,
    data: { groups_count: 1 },
  })

  for (const [competitionId, offset] of [
    [directReadyId, 9],
    [directDoneId, 11],
  ]) {
    await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${competitionId}/registrations`,
      expectedStatus: 201,
      data: { player_id: playerIds[offset] },
    })
    await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${competitionId}/registrations`,
      expectedStatus: 201,
      data: { player_id: playerIds[offset + 1] },
    })
  }

  const bracket = await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${directDoneId}/bracket`,
    expectedStatus: 201,
    data: {},
  })
  const finalGame = (bracket.body.data.games ?? []).find((game) => game.round === 'Final')
  expect(finalGame?.id).toBeTruthy()
  await apiRequest(page, {
    method: 'POST',
    path: `/games/${finalGame.id}/sets`,
    expectedStatus: 200,
    data: { set_number: 1, player1_score: 11, player2_score: 0 },
  })

  expect(inProgressCompetition.body.data.id).toBeTruthy()
  expect(finishedCompetition.body.data.id).toBeTruthy()
  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${inProgress.body.data.id}/publish`,
    expectedStatus: 200,
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${finished.body.data.id}/publish`,
    expectedStatus: 200,
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${finished.body.data.id}/close`,
    expectedStatus: 200,
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${tournamentId}/publish`,
    expectedStatus: 200,
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${empty.body.data.id}/publish`,
    expectedStatus: 200,
  })

  const club = await apiRequest(page, {
    method: 'POST',
    path: '/tournaments',
    expectedStatus: 201,
    data: {
      name: CLUB_TOURNAMENT,
      location: 'Club Central',
      start_date: start,
      end_date: addDays(start, 2),
      status: 'in_progress',
    },
  })
  const clubSingles = await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${club.body.data.id}/competitions`,
    expectedStatus: 201,
    data: competitionPayload(CLUB_SINGLES, 'singles'),
  })
  const clubDoubles = await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${club.body.data.id}/competitions`,
    expectedStatus: 201,
    data: competitionPayload(CLUB_DOUBLES, 'doubles'),
  })
  const clubPlayerIds = []

  for (const [firstName, lastName] of [
    ['Ana', 'Gómez'],
    ['Luis', 'Pérez'],
    ['María', 'Sosa'],
    ['Pedro', 'Ruiz'],
  ]) {
    const response = await apiRequest(page, {
      method: 'POST',
      path: '/players',
      expectedStatus: 201,
      data: { first_name: firstName, last_name: lastName },
    })
    clubPlayerIds.push(response.body.data.id)
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${clubSingles.body.data.id}/registrations`,
    expectedStatus: 201,
    data: { player_id: clubPlayerIds[0] },
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${clubSingles.body.data.id}/registrations`,
    expectedStatus: 201,
    data: { player_id: clubPlayerIds[1] },
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${clubDoubles.body.data.id}/registrations`,
    expectedStatus: 201,
    data: { player_ids: [clubPlayerIds[2], clubPlayerIds[3]] },
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${club.body.data.id}/publish`,
    expectedStatus: 200,
  })

  const anonymous = await browser.newContext({ baseURL: process.env.E2E_BASE_URL })
  await anonymous.addInitScript(() => localStorage.setItem('theme', 'light'))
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

  const homePath = `/p/${publicId}`

  await openPublic(visitor, homePath)
  await expect(visitor.getByRole('heading', { level: 1, name: TOURNAMENT })).toBeVisible()
  await expect(visitor.getByRole('heading', { name: 'Competencias', exact: true })).toBeVisible()
  await expect(visitor.getByRole('button', { name: 'Más opciones' })).toBeVisible()
  await expect(visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true })).toBeVisible()
  await expect(visitor.getByText('Borrador', { exact: true })).toHaveCount(0)
  await expect(visitor.getByRole('button', { name: 'Todas', exact: true })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 3, name: LONG_SINGLES })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 3, name: TOKEN_SINGLES })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 3, name: DOUBLES })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 3, name: PENDING_GROUPS })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 3, name: LIVE_GROUPS })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 3, name: DIRECT_READY })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 3, name: DIRECT_DONE })).toBeVisible()
  await expect(visitor.getByText(TEAM)).toHaveCount(0)
  await expect(visitor.getByText(PLAYER)).toHaveCount(0)
  await expect(visitor.getByText('2 jugadores inscriptos').first()).toBeVisible()
  await expect(visitor.getByText('1 pareja inscripta')).toBeVisible()
  await expect(visitor.getByText('1 jugador inscripto')).toBeVisible()
  await expect(visitor.getByText('0 jugadores inscriptos')).toBeVisible()
  await expect(visitor.getByText('4 jugadores inscriptos')).toBeVisible()
  await expect(visitor.getByText('Próximamente').first()).toBeVisible()
  await expect(visitor.getByText('En curso').first()).toBeVisible()
  await expect(visitor.getByText('Finalizada').first()).toBeVisible()
  await expect(visitor.getByText('Fase de grupos').first()).toBeVisible()
  await expect(visitor.getByText('Eliminatorias').first()).toBeVisible()
  await expect(visitor.getByText('Sin grupos')).toHaveCount(0)
  await expect(visitor.getByText('Lista para generar llave')).toHaveCount(0)
  await captureMatrix(visitor, 'home', async (viewport) => {
    const tops = await visitor.locator('ul article').evaluateAll((articles) =>
      articles.slice(0, 2).map((article) => article.getBoundingClientRect().top),
    )

    if (viewport.width >= 768) {
      expect(Math.abs(tops[0] - tops[1])).toBeLessThan(4)
    } else {
      expect(tops[1]).toBeGreaterThan(tops[0] + 20)
    }
  })

  await visitor.setViewportSize({ width: 390, height: 844 })
  const themeButton = visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true })
  const menuButton = visitor.getByRole('button', { name: 'Más opciones' })
  await themeButton.focus()
  await visitor.keyboard.press('Tab')
  await expect(menuButton).toBeFocused()
  await visitor.keyboard.press('Shift+Tab')
  await expect(themeButton).toBeFocused()
  const focusRing = await themeButton.evaluate((element) => getComputedStyle(element).boxShadow)
  expect(focusRing).not.toBe('none')
  await visitor.keyboard.press('Tab')
  await expect(menuButton).toBeFocused()
  await visitor.keyboard.press('Enter')
  await visitor.keyboard.press('Tab')
  await expect(visitor.getByRole('link', { name: 'Administración' })).toBeFocused()
  await shot(visitor, '390x844-light-focus')

  await visitor.getByRole('button', { name: 'Singles', exact: true }).click()
  await expect(visitor.getByRole('heading', { level: 3, name: DOUBLES })).toHaveCount(0)
  await expect(visitor.getByRole('heading', { level: 3, name: LONG_SINGLES })).toBeVisible()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-filter-singles')
  await visitor.getByRole('button', { name: 'Dobles', exact: true }).click()
  await expect(visitor.getByRole('heading', { level: 3, name: LONG_SINGLES })).toHaveCount(0)
  await expect(visitor.getByText('1 pareja inscripta')).toBeVisible()
  await shot(visitor, '390x844-light-filter-doubles')
  await visitor.getByRole('button', { name: 'Todas', exact: true }).click()

  await visitor.reload()
  await expect(visitor.getByRole('heading', { level: 1, name: TOURNAMENT })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 3, name: DOUBLES })).toBeVisible()

  await openPublic(visitor, `/p/${club.body.data.public_id}`)
  await expect(visitor.getByRole('heading', { level: 1, name: CLUB_TOURNAMENT })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 3, name: CLUB_SINGLES })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 3, name: CLUB_DOUBLES })).toBeVisible()
  await expect(visitor.getByText('En curso', { exact: true }).first()).toBeVisible()
  await expect(visitor.getByText('2 jugadores inscriptos')).toBeVisible()
  await expect(visitor.getByText('1 pareja inscripta')).toBeVisible()
  await expect(visitor.getByText('Ana')).toHaveCount(0)
  await captureMatrix(visitor, 'club')

  await openPublic(visitor, `/p/${inProgress.body.data.public_id}`)
  await expect(visitor.getByRole('heading', { level: 1, name: IN_PROGRESS_TOURNAMENT })).toBeVisible()
  await expect(visitor.getByText('En curso', { exact: true }).first()).toBeVisible()
  await expect(visitor.getByText('Próximamente').first()).toBeVisible()
  await captureMatrix(visitor, 'in-progress')

  await openPublic(visitor, `/p/${finished.body.data.public_id}`)
  await expect(visitor.getByRole('heading', { level: 1, name: FINISHED_TOURNAMENT })).toBeVisible()
  await expect(visitor.getByText('Finalizado', { exact: true })).toBeVisible()
  await expect(visitor.getByText('No disputada', { exact: true })).toBeVisible()
  await expect(visitor.getByText('Próximamente')).toHaveCount(0)
  await expect(visitor.getByText('0 jugadores inscriptos')).toBeVisible()
  await captureMatrix(visitor, 'finished')

  await openPublic(visitor, `/p/${emptyPublicId}`)
  await expect(visitor.getByRole('heading', { level: 1, name: EMPTY_TOURNAMENT })).toBeVisible()
  await expect(visitor.getByText('Todavía no hay competencias públicas para consultar.')).toBeVisible()
  await expect(visitor.getByRole('button', { name: 'Todas', exact: true })).toHaveCount(0)
  await captureMatrix(visitor, 'empty')

  let releaseTournament
  const holdTournament = new Promise((resolve) => {
    releaseTournament = resolve
  })
  await visitor.route('**/api/v1/public/tournaments/**', async (route) => {
    if (route.request().url().includes('/competitions')) {
      await route.fallback()
      return
    }

    await holdTournament
    await route.fallback()
  })
  await visitor.setViewportSize({ width: 360, height: 800 })
  await visitor.evaluate(() => localStorage.setItem('theme', 'light'))
  const tournamentNavigation = visitor.goto(homePath)
  await expect(visitor.getByText('Cargando torneo...')).toBeVisible()
  await captureMatrix(visitor, 'loading-tournament')

  releaseTournament()
  await tournamentNavigation
  await visitor.unroute('**/api/v1/public/tournaments/**')

  let releaseCompetitions
  const holdCompetitions = new Promise((resolve) => {
    releaseCompetitions = resolve
  })
  await visitor.route('**/api/v1/public/tournaments/*/competitions', async (route) => {
    await holdCompetitions
    await route.fallback()
  })
  const competitionsNavigation = visitor.goto(homePath)
  await expect(visitor.getByRole('heading', { level: 1, name: TOURNAMENT })).toBeVisible()
  await expect(visitor.getByText('Cargando competencias...')).toBeVisible()
  await captureMatrix(visitor, 'loading-competitions')

  releaseCompetitions()
  await competitionsNavigation
  await visitor.unroute('**/api/v1/public/tournaments/*/competitions')

  await visitor.route('**/api/v1/public/tournaments/**', (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Error' }),
    }),
  )
  await openPublic(visitor, homePath)
  await expect(visitor.getByRole('heading', { name: 'No se pudo completar la consulta' })).toBeVisible()
  await expect(visitor.getByText('No se pudo consultar este torneo.')).toBeVisible()
  await expect(visitor.getByRole('heading', { name: 'Sin conexión' })).toHaveCount(0)
  await expect(visitor.getByRole('button', { name: 'Reintentar' })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 1, name: TOURNAMENT })).toHaveCount(0)
  await captureMatrix(visitor, 'error')
  await visitor.unroute('**/api/v1/public/tournaments/**')
  await visitor.getByRole('button', { name: 'Reintentar' }).click()
  await expect(visitor.getByRole('heading', { level: 1, name: TOURNAMENT })).toBeVisible()

  await visitor.route('**/api/v1/public/tournaments/**', (route) => route.abort('failed'))
  await openPublic(visitor, homePath)
  await expect(visitor.getByRole('heading', { name: 'Sin conexión' })).toBeVisible()
  await expect(visitor.getByText('No hay conexión para consultar el torneo.')).toBeVisible()
  await visitor.unroute('**/api/v1/public/tournaments/**')
  await visitor.getByRole('button', { name: 'Reintentar' }).click()
  await expect(visitor.getByRole('heading', { level: 1, name: TOURNAMENT })).toBeVisible()

  await visitor.route('**/api/v1/public/tournaments/**', (route) =>
    route.fulfill({
      status: 429,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Too Many Attempts.' }),
    }),
  )
  await openPublic(visitor, homePath)
  await expect(visitor.getByRole('heading', { name: 'Demasiadas consultas' })).toBeVisible()
  await expect(visitor.getByText('Esperá un momento e intentá de nuevo.')).toBeVisible()
  await captureMatrix(visitor, 'rate-limit')
  await visitor.unroute('**/api/v1/public/tournaments/**')

  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${tournamentId}/unpublish`,
    expectedStatus: 200,
  })
  await openPublic(visitor, homePath)
  await expect(visitor.getByText(UNAVAILABLE)).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 1, name: TOURNAMENT })).toHaveCount(0)
  await expect(visitor.getByText(LONG_SINGLES)).toHaveCount(0)
  await captureMatrix(visitor, 'unavailable')

  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${tournamentId}/publish`,
    expectedStatus: 200,
  })
  await visitor.reload()
  await expect(visitor.getByRole('heading', { level: 1, name: TOURNAMENT })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 3, name: DOUBLES })).toBeVisible()
  await expect(visitor.getByText(TEAM)).toHaveCount(0)

  expect(observed.some((entry) => /\/realms\/|openid-connect|\/api\/v1\/me/.test(entry.url))).toBe(false)
  expect(observed.length).toBeGreaterThan(0)

  for (const entry of observed) {
    expect(entry.url).toContain('/api/v1/public/')
    expect(entry.authorization).toBe('')
  }

  await anonymous.close()
})
