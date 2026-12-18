import { execFile } from 'node:child_process'
import { copyFile, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { expect, test } from '../support/fixture.js'
import { apiRequest } from '../support/apiSession.js'
import { loginAsRole } from '../support/roleAuth.js'
import { DEFAULT_LOCATION, escapeRegExp, executionDate } from '../support/ui.js'

test.use({ video: 'off' })

const exec = promisify(execFile)
const REVIEW_DIR = process.env.PUB003_REVIEW_DIR || join(homedir(), 'tdm-review', 'pub-003-ui')
const TOURNAMENT = 'Copa Pública de Prueba con un nombre bastante largo para el celular'
const GROUPS = 'Primera categoría singles de verano con nombre extenso para revisar el salto de línea'
const KNOCKOUT = 'Dobles de eliminación directa con un nombre largo para el celular'
const FOREIGN = 'Competencia de otro torneo que no debe verse'
const TEAM = 'Equipos que no deben verse'
const PLAYER = 'OcultoUno'
const TOURNAMENT_UNAVAILABLE = 'Este torneo no está disponible para consulta pública.'
const COMPETITION_UNAVAILABLE = 'Esta competencia no está disponible para consulta pública.'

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

async function assertDetailColumns(page, viewport) {
  const boxes = await page.locator('#public-format-heading, #public-matches-heading').evaluateAll((headings) =>
    headings.map((heading) => {
      const card = heading.closest('section').getBoundingClientRect()

      return { top: card.top, left: card.left, right: card.right, bottom: card.bottom }
    }),
  )

  expect(boxes).toHaveLength(2)
  const [format, rules] = boxes

  if (viewport.width >= 768) {
    expect(Math.abs(format.top - rules.top)).toBeLessThan(4)
    expect(rules.left).toBeGreaterThan(format.right - 2)
    expect(rules.right - rules.left).toBeGreaterThan(format.right - format.left)
    expect(format.bottom).toBeLessThan(rules.bottom - 8)
  } else {
    expect(rules.top).toBeGreaterThan(format.bottom - 2)
  }
}

async function captureMatrix(page, prefix) {
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    await ensureLight(page)
    await assertDetailColumns(page, viewport)
    await assertNoHorizontalOverflow(page)
    await shot(page, `${viewport.name}-light-${prefix}`)
    await page.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
    await assertNoHorizontalOverflow(page)
    await shot(page, `${viewport.name}-dark-${prefix}`)
    await page.getByRole('button', { name: 'Activar modo claro', exact: true }).click()
  }
}

async function openPublic(page, path) {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(path)
}

async function contrast(page, selector) {
  return page.locator(selector).first().evaluate((element) => {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { willReadFrequently: true })
    const rgb = (color) => {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = '#000'
      context.fillStyle = color
      context.fillRect(0, 0, 1, 1)

      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3)
    }
    const channel = (value) => {
      const scaled = value / 255

      return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4
    }
    const luminance = (color) => 0.2126 * channel(color[0]) + 0.7152 * channel(color[1]) + 0.0722 * channel(color[2])
    const foreground = rgb(getComputedStyle(element).color)
    let node = element
    let background = null

    while (node) {
      const color = getComputedStyle(node).backgroundColor

      if (color && color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') {
        background = rgb(color)
        break
      }

      node = node.parentElement
    }

    if (!background) {
      return 0
    }

    const lighter = Math.max(luminance(foreground), luminance(background))
    const darker = Math.min(luminance(foreground), luminance(background))

    return (lighter + 0.05) / (darker + 0.05)
  })
}

async function publishReview(dir) {
  const summary = join(dir, 'review-summary')
  await mkdir(summary, { recursive: true })
  const picks = [
    ['390x844-light-groups.png', '01-mobile-light-groups.png'],
    ['390x844-dark-knockout.png', '02-mobile-dark-knockout.png'],
    ['1366x768-light-knockout.png', '03-desktop-light-knockout.png'],
    ['1920x1080-dark-groups.png', '04-desktop-dark-groups.png'],
    ['360x800-light-loading.png', '05-loading.png'],
    ['360x800-light-unavailable.png', '06-unavailable.png'],
  ]

  for (const [source, target] of picks) {
    await copyFile(join(dir, source), join(summary, target))
  }

  await exec('python3', ['-c', `
from PIL import Image
import sys

source, summary = sys.argv[1], sys.argv[2]

def fit(name, width):
    image = Image.open(f"{source}/{name}").convert("RGB")
    height = max(1, round(image.height * width / image.width))
    return image.resize((width, height), Image.Resampling.LANCZOS)

def stack(images, path, gap=12, background=(241, 245, 249)):
    width = max(image.width for image in images)
    height = sum(image.height for image in images) + gap * (len(images) - 1)
    canvas = Image.new("RGB", (width, height), background)
    top = 0
    for image in images:
        canvas.paste(image, (0, top))
        top += image.height + gap
    canvas.save(path)

def row(images, path, gap=12, background=(241, 245, 249)):
    width = sum(image.width for image in images) + gap * (len(images) - 1)
    height = max(image.height for image in images)
    canvas = Image.new("RGB", (width, height), background)
    left = 0
    for image in images:
        canvas.paste(image, (left, 0))
        left += image.width + gap
    canvas.save(path)

stack([
    fit("390x844-light-groups.png", 390),
    fit("390x844-dark-knockout.png", 390),
], f"{summary}/mobile-review.png")
row([
    fit("1366x768-light-groups.png", 680),
    fit("1366x768-dark-knockout.png", 680),
], f"{summary}/desktop-review.png")
`, REVIEW_DIR, summary])
}

test('P3: detalle público de una competencia', async ({ page, browser }) => {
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
  const foreignTournament = await apiRequest(page, {
    method: 'POST',
    path: '/tournaments',
    expectedStatus: 201,
    data: {
      name: 'Torneo ajeno',
      location: DEFAULT_LOCATION,
      start_date: start,
    },
  })
  const tournamentId = created.body.data.id
  const publicId = created.body.data.public_id
  const categories = await apiRequest(page, { path: '/categories', expectedStatus: 200 })
  const category = categories.body.data[0]
  const formats = await apiRequest(page, { path: '/team-tie-formats', expectedStatus: 200 })
  const formatId = formats.body.data[0]?.id

  expect(category?.id).toBeTruthy()
  expect(category.name).not.toBe(GROUPS)
  expect(category.name).not.toBe(KNOCKOUT)
  expect(formatId).toBeTruthy()

  const createCompetition = async (targetId, name, type, extra = {}) => {
    const response = await apiRequest(page, {
      method: 'POST',
      path: `/tournaments/${targetId}/competitions`,
      expectedStatus: 201,
      data: {
        name,
        category_id: category.id,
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
      },
    })

    return response.body.data.id
  }

  const groupsId = await createCompetition(tournamentId, GROUPS, 'singles', {
    group_stage_best_of: 3,
    qualified_per_group: 2,
    knockout_stage_best_of: 5,
    semifinal_best_of: 5,
    final_best_of: 7,
    third_place_mode: 'playoff',
  })
  const knockoutId = await createCompetition(tournamentId, KNOCKOUT, 'doubles', {
    format: 'knockout_direct',
    group_stage_best_of: 3,
    qualified_per_group: 4,
    knockout_stage_best_of: 5,
    semifinal_best_of: 7,
    final_best_of: 7,
    third_place_mode: 'shared',
  })
  const teamId = await createCompetition(tournamentId, TEAM, 'team', {
    team_size: 2,
    team_tie_format_id: formatId,
  })
  const foreignId = await createCompetition(foreignTournament.body.data.id, FOREIGN, 'singles')

  const playerIds = []

  for (let index = 1; index <= 6; index += 1) {
    const response = await apiRequest(page, {
      method: 'POST',
      path: '/players',
      expectedStatus: 201,
      data: { first_name: PLAYER, last_name: `Detalle${index}` },
    })
    playerIds.push(response.body.data.id)
  }

  for (const playerId of playerIds.slice(0, 2)) {
    await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${groupsId}/registrations`,
      expectedStatus: 201,
      data: { player_id: playerId },
    })
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${groupsId}/groups`,
    expectedStatus: 201,
    data: { name: 'Grupo A' },
  })

  for (const pair of [playerIds.slice(2, 4), playerIds.slice(4, 6)]) {
    await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${knockoutId}/registrations`,
      expectedStatus: 201,
      data: { player_ids: pair },
    })
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${tournamentId}/publish`,
    expectedStatus: 200,
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${foreignTournament.body.data.id}/publish`,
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
  const groupsPath = `/p/${publicId}/competitions/${groupsId}`
  const knockoutPath = `/p/${publicId}/competitions/${knockoutId}`

  await openPublic(visitor, homePath)
  await expect(visitor.getByRole('heading', { level: 1, name: TOURNAMENT })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 3, name: GROUPS })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 3, name: KNOCKOUT })).toBeVisible()
  await expect(visitor.getByText(TEAM)).toHaveCount(0)
  await expect(visitor.getByText(PLAYER)).toHaveCount(0)
  const card = visitor.getByRole('link', { name: new RegExp(escapeRegExp(GROUPS)) })
  await expect(card).toBeVisible()
  const cardBox = await card.boundingBox()
  expect(cardBox?.height ?? 0).toBeGreaterThanOrEqual(44)

  await card.click()
  await expect(visitor).toHaveURL(new RegExp(`/competitions/${groupsId}$`))
  await expect(visitor.getByRole('heading', { level: 1, name: GROUPS })).toBeVisible()
  await expect(visitor.getByText(TOURNAMENT)).toBeVisible()
  await expect(visitor.getByText(category.name, { exact: true })).toBeVisible()
  await expect(visitor.getByText('2 jugadores inscriptos')).toBeVisible()
  await expect(visitor.getByRole('heading', { name: 'Reglas de juego' })).toBeVisible()
  await expect(visitor.getByText('Fase de grupos', { exact: true })).toHaveCount(2)
  await expect(visitor.getByText('Semifinales', { exact: true })).toBeVisible()
  await expect(visitor.getByText('Fase de grupos + eliminatoria')).toBeVisible()
  await expect(visitor.getByText('11 puntos por set')).toBeVisible()
  await expect(visitor.getByText('2 jugadores clasifican por grupo')).toBeVisible()
  await expect(visitor.getByText('Mejor de 3 sets')).toBeVisible()
  await expect(visitor.getByText('Mejor de 7 sets')).toBeVisible()
  await expect(visitor.getByText('Partido por tercer puesto')).toBeVisible()
  await expect(visitor.getByText('Grupo A')).toHaveCount(0)
  await expect(visitor.getByText(PLAYER)).toHaveCount(0)
  expect(await contrast(visitor, 'h1')).toBeGreaterThan(4.5)
  await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).focus()
  await visitor.keyboard.press('Tab')
  await expect(visitor.getByRole('button', { name: 'Más opciones' })).toBeFocused()
  await visitor.keyboard.press('Tab')
  await expect(visitor.getByRole('link', { name: 'Volver al torneo' })).toBeFocused()
  const focusRing = await visitor.getByRole('link', { name: 'Volver al torneo' }).evaluate((element) => getComputedStyle(element).boxShadow)
  expect(focusRing).not.toBe('none')
  const backBox = await visitor.getByRole('link', { name: 'Volver al torneo' }).boundingBox()
  expect(backBox?.height ?? 0).toBeGreaterThanOrEqual(44)

  await captureMatrix(visitor, 'groups')
  await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
  expect(await contrast(visitor, 'h1')).toBeGreaterThan(4.5)
  await visitor.getByRole('button', { name: 'Activar modo claro', exact: true }).click()

  await openPublic(visitor, groupsPath)
  await expect(visitor.getByRole('heading', { level: 1, name: GROUPS })).toBeVisible()
  await visitor.reload()
  await expect(visitor.getByRole('heading', { level: 1, name: GROUPS })).toBeVisible()
  await expect(visitor.getByText('2 jugadores clasifican por grupo')).toBeVisible()

  await openPublic(visitor, knockoutPath)
  await expect(visitor.getByRole('heading', { level: 1, name: KNOCKOUT })).toBeVisible()
  await visitor.reload()
  await expect(visitor.getByText('Eliminación directa', { exact: true })).toBeVisible()
  await expect(visitor.getByText('2 parejas inscriptas')).toBeVisible()
  await expect(visitor.getByRole('tab', { name: 'Eliminatorias' })).toBeVisible()
  await expect(visitor.getByText('Eliminatorias', { exact: true })).toHaveCount(3)
  await expect(visitor.getByText('Compartido', { exact: true })).toBeVisible()
  await expect(visitor.getByText('Mejor de 1 set')).toHaveCount(0)
  await expect(visitor.getByText(/clasifican por grupo/)).toHaveCount(0)
  await expect(visitor.getByText('Semifinales', { exact: true })).toBeVisible()
  await expect(visitor.getByText('Fase de grupos', { exact: true })).toHaveCount(0)
  await expect(visitor.getByText(PLAYER)).toHaveCount(0)
  await captureMatrix(visitor, 'knockout')

  await visitor.setViewportSize({ width: 390, height: 844 })
  await ensureLight(visitor)
  await visitor.getByRole('link', { name: 'Volver al torneo' }).click()
  await expect(visitor.getByRole('heading', { level: 1, name: TOURNAMENT })).toBeVisible()
  await visitor.getByRole('button', { name: 'Dobles', exact: true }).click()
  await expect(visitor).toHaveURL(/modality=doubles/)
  await expect(visitor.getByRole('heading', { level: 3, name: GROUPS })).toHaveCount(0)
  await visitor.getByRole('link', { name: new RegExp(escapeRegExp(KNOCKOUT)) }).click()
  await expect(visitor).toHaveURL(new RegExp(`/competitions/${knockoutId}\\?modality=doubles`))
  await visitor.getByRole('link', { name: 'Volver al torneo' }).click()
  await expect(visitor).toHaveURL(/modality=doubles/)
  await expect(visitor.getByRole('heading', { level: 3, name: KNOCKOUT })).toBeVisible()
  await visitor.goBack()
  await expect(visitor.getByRole('heading', { level: 1, name: KNOCKOUT })).toBeVisible()
  await visitor.goForward()
  await expect(visitor).toHaveURL(/modality=doubles/)
  await expect(visitor.getByRole('heading', { level: 3, name: GROUPS })).toHaveCount(0)
  await visitor.reload()
  await expect(visitor).toHaveURL(/modality=doubles/)
  await expect(visitor.getByRole('heading', { level: 3, name: KNOCKOUT })).toBeVisible()
  await visitor.getByRole('button', { name: 'Todas', exact: true }).click()
  await expect(visitor).not.toHaveURL(/modality=/)
  await expect(visitor.getByRole('heading', { level: 3, name: GROUPS })).toBeVisible()

  await openPublic(visitor, `${homePath}?modality=equipos`)
  await expect(visitor).not.toHaveURL(/modality=/)
  await expect(visitor.getByRole('heading', { level: 3, name: GROUPS })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 3, name: KNOCKOUT })).toBeVisible()

  await openPublic(visitor, `/p/${publicId}/competitions/999999`)
  await expect(visitor.getByText(COMPETITION_UNAVAILABLE)).toBeVisible()
  await expect(visitor.getByRole('link', { name: 'Volver al torneo' })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 1, name: GROUPS })).toHaveCount(0)

  await openPublic(visitor, `/p/${publicId}/competitions/${foreignId}`)
  await expect(visitor.getByText(COMPETITION_UNAVAILABLE)).toBeVisible()
  await expect(visitor.getByText(FOREIGN)).toHaveCount(0)

  await openPublic(visitor, `/p/${publicId}/competitions/${teamId}`)
  await expect(visitor.getByText(COMPETITION_UNAVAILABLE)).toBeVisible()
  await expect(visitor.getByText(TEAM)).toHaveCount(0)

  let releaseDetail
  const holdDetail = new Promise((resolve) => {
    releaseDetail = resolve
  })
  await visitor.route(/\/api\/v1\/public\/tournaments\/[^/]+\/competitions\/\d+(?:\?|$)/, async (route) => {
    await holdDetail
    await route.fallback()
  })
  await visitor.setViewportSize({ width: 360, height: 800 })
  await ensureLight(visitor)
  const detailNavigation = visitor.goto(groupsPath)
  await expect(visitor.getByText('Cargando competencia...')).toBeVisible()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '360x800-light-loading')
  releaseDetail()
  await detailNavigation
  await visitor.unroute(/\/api\/v1\/public\/tournaments\/[^/]+\/competitions\/\d+(?:\?|$)/)
  await expect(visitor.getByRole('heading', { level: 1, name: GROUPS })).toBeVisible()

  await visitor.route(/\/api\/v1\/public\/tournaments\/[^/]+\/competitions\/\d+(?:\?|$)/, (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Error' }),
    }),
  )
  await openPublic(visitor, groupsPath)
  await expect(visitor.getByRole('heading', { name: 'No se pudo completar la consulta' })).toBeVisible()
  await expect(visitor.getByText('No se pudo consultar esta competencia.')).toBeVisible()
  await expect(visitor.getByRole('heading', { name: 'Sin conexión' })).toHaveCount(0)
  await expect(visitor.getByRole('button', { name: 'Reintentar' })).toBeVisible()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-error')
  await visitor.unroute(/\/api\/v1\/public\/tournaments\/[^/]+\/competitions\/\d+(?:\?|$)/)
  await visitor.getByRole('button', { name: 'Reintentar' }).click()
  await expect(visitor.getByRole('heading', { level: 1, name: GROUPS })).toBeVisible()

  await visitor.route(/\/api\/v1\/public\/tournaments\/[^/]+\/competitions\/\d+(?:\?|$)/, (route) =>
    route.fulfill({
      status: 429,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Too Many Attempts.' }),
    }),
  )
  await openPublic(visitor, knockoutPath)
  await expect(visitor.getByRole('heading', { name: 'Demasiadas consultas' })).toBeVisible()
  await expect(visitor.getByText('Esperá un momento e intentá de nuevo.')).toBeVisible()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-rate-limit')
  await visitor.unroute(/\/api\/v1\/public\/tournaments\/[^/]+\/competitions\/\d+(?:\?|$)/)

  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${tournamentId}/unpublish`,
    expectedStatus: 200,
  })
  await openPublic(visitor, groupsPath)
  await expect(visitor.getByText(TOURNAMENT_UNAVAILABLE)).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 1, name: GROUPS })).toHaveCount(0)
  await visitor.setViewportSize({ width: 360, height: 800 })
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '360x800-light-unavailable')
  await visitor.setViewportSize({ width: 1366, height: 768 })
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '1366x768-light-unavailable')

  expect(observed.some((entry) => /\/realms\/|openid-connect|\/api\/v1\/me/.test(entry.url))).toBe(false)
  expect(observed.length).toBeGreaterThan(0)

  for (const entry of observed) {
    expect(entry.url).toContain('/api/v1/public/')
    expect(entry.authorization).toBe('')
  }

  await publishReview(REVIEW_DIR)
  await anonymous.close()
})
