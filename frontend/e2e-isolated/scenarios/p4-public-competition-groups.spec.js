import { execFile } from 'node:child_process'
import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { expect, test } from '../support/fixture.js'
import { apiRequest } from '../support/apiSession.js'
import { loginAsRole } from '../support/roleAuth.js'
import { DEFAULT_LOCATION, escapeRegExp, executionDate } from '../support/ui.js'

test.use({ video: 'off' })

const exec = promisify(execFile)
const REVIEW_DIR = process.env.PUB004D_REVIEW_DIR || '/home/charss/tdm-review/pub-004d-ui'
const TOURNAMENT = 'Copa Pública de Prueba con un nombre bastante largo para el celular'
const SINGLES = 'Primera categoría singles de verano con nombre extenso para revisar el salto de línea'
const DOUBLES = 'Dobles con parejas de nombre extenso para el celular'
const KNOCKOUT = 'Eliminación directa sin fase de grupos'
const EMPTY = 'Competencia que todavía no tiene grupos'
const REGEN = 'Competencia para regenerar grupos'
const REGEN_GROUP = 'Grupo que se va a reemplazar'
const ZONE = 'Zona de honor'
const LONG_GROUP = 'Zona norte del club con un nombre manual bastante largo para el celular'
const EMPTY_GROUP = 'Sin jugadores en esta zona'
const ANA = 'Ana Fernández del Valle'
const BETO = 'Beto López'
const CARLA = 'Carla Díaz'
const DIEGO = 'Diego Suárez'
const PAIR_ONE = 'Valentina Fernández del Valle / Martina Alonso de los Ríos'
const PAIR_TWO = 'Sofía Benítez / Lucía Castro'
const COMPETITION_UNAVAILABLE = 'Esta competencia no está disponible para consulta pública.'
const GROUPS_ROUTE = /\/api\/v1\/public\/tournaments\/[^/]+\/competitions\/\d+\/groups(?:\?|$)/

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
    ['390x844-light-singles.png', '01-mobile-light-singles.png'],
    ['390x844-dark-doubles.png', '02-mobile-dark-doubles.png'],
    ['360x800-light-manual.png', '03-mobile-manual.png'],
    ['390x844-light-empty.png', '04-mobile-empty.png'],
    ['1366x768-light-singles.png', '05-desktop-light-singles.png'],
    ['1920x1080-dark-singles.png', '06-desktop-dark-singles.png'],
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
    fit("390x844-light-singles.png", 390),
    fit("390x844-dark-doubles.png", 390),
], f"{summary}/mobile-review.png")
row([
    fit("1366x768-light-singles.png", 680),
    fit("1366x768-dark-singles.png", 680),
], f"{summary}/desktop-review.png")
`, REVIEW_DIR, summary])
}

test('P4: grupos públicos de una competencia', async ({ page, browser }) => {
  await mkdir(REVIEW_DIR, { recursive: true })
  await loginAsRole(page, 'organizer')

  const start = executionDate()
  const created = await apiRequest(page, {
    method: 'POST',
    path: '/tournaments',
    expectedStatus: 201,
    data: {
      name: TOURNAMENT,
      location: DEFAULT_LOCATION,
      start_date: start,
      end_date: addDays(start, 2),
    },
  })
  const tournamentId = created.body.data.id
  const publicId = created.body.data.public_id
  const categories = await apiRequest(page, { path: '/categories', expectedStatus: 200 })
  const category = categories.body.data[0]

  expect(category?.id).toBeTruthy()

  const createCompetition = async (name, type, extra = {}) => {
    const response = await apiRequest(page, {
      method: 'POST',
      path: `/tournaments/${tournamentId}/competitions`,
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

  const createGroup = async (competitionId, name) => {
    const response = await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${competitionId}/groups`,
      expectedStatus: 201,
      data: { name },
    })

    return response.body.data.id
  }

  const createPlayer = async (first, last) => {
    const response = await apiRequest(page, {
      method: 'POST',
      path: '/players',
      expectedStatus: 201,
      data: { first_name: first, last_name: last },
    })

    return response.body.data.id
  }

  const singlesId = await createCompetition(SINGLES, 'singles')
  const doublesId = await createCompetition(DOUBLES, 'doubles', { qualified_per_group: 1 })
  const knockoutId = await createCompetition(KNOCKOUT, 'singles', { format: 'knockout_direct' })
  const emptyId = await createCompetition(EMPTY, 'singles')
  const zoneId = await createGroup(singlesId, ZONE)
  const longGroupId = await createGroup(singlesId, LONG_GROUP)
  const emptyGroupId = await createGroup(singlesId, EMPTY_GROUP)

  // Completar 16 grupos para la llave con dos clasificados por grupo.
  for (let index = 27; index <= 39; index += 1) {
    await createGroup(singlesId, `Zona ${index}`)
  }

  const ana = await createPlayer('Ana', 'Fernández del Valle')
  const beto = await createPlayer('Beto', 'López')
  const carla = await createPlayer('Carla', 'Díaz')
  const diego = await createPlayer('Diego', 'Suárez')

  for (const playerId of [ana, beto, carla, diego]) {
    await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${singlesId}/registrations`,
      expectedStatus: 201,
      data: { player_id: playerId },
    })
    await apiRequest(page, {
      method: 'POST',
      path: `/groups/${zoneId}/players`,
      expectedStatus: 201,
      data: { player_id: playerId },
    })
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/groups/${zoneId}/round-robin-games`,
    expectedStatus: 201,
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/groups/${zoneId}/player-status`,
    expectedStatus: 201,
    data: { player_id: beto, status: 'withdrawn' },
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/groups/${zoneId}/player-status`,
    expectedStatus: 201,
    data: { player_id: diego, status: 'disqualified' },
  })

  const pairPlayers = [
    await createPlayer('Valentina', 'Fernández del Valle'),
    await createPlayer('Martina', 'Alonso de los Ríos'),
    await createPlayer('Sofía', 'Benítez'),
    await createPlayer('Lucía', 'Castro'),
  ]
  const pairEntries = []

  for (const pair of [pairPlayers.slice(0, 2), pairPlayers.slice(2, 4)]) {
    const response = await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${doublesId}/registrations`,
      expectedStatus: 201,
      data: { player_ids: pair },
    })
    pairEntries.push(response.body.data.id)
  }

  const doublesGroupId = await createGroup(doublesId, 'Parejas del mediodía')

  for (const entryId of pairEntries) {
    await apiRequest(page, {
      method: 'POST',
      path: `/groups/${doublesGroupId}/players`,
      expectedStatus: 201,
      data: { competition_entry_id: entryId },
    })
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/groups/${doublesGroupId}/round-robin-games`,
    expectedStatus: 201,
  })

  for (const playerId of [ana, beto]) {
    await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${knockoutId}/registrations`,
      expectedStatus: 201,
      data: { player_id: playerId },
    })
  }

  const regenId = await createCompetition(REGEN, 'singles')
  const regenGroupId = await createGroup(regenId, REGEN_GROUP)

  for (const name of ['Nico', 'Otto']) {
    const playerId = await createPlayer(name, 'Regenera')
    await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${regenId}/registrations`,
      expectedStatus: 201,
      data: { player_id: playerId },
    })
    await apiRequest(page, {
      method: 'POST',
      path: `/groups/${regenGroupId}/players`,
      expectedStatus: 201,
      data: { player_id: playerId },
    })
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${tournamentId}/publish`,
    expectedStatus: 200,
  })

  const anonymous = await browser.newContext({ baseURL: process.env.E2E_BASE_URL })
  await anonymous.addInitScript(() => localStorage.setItem('theme', 'light'))
  const visitor = await anonymous.newPage()
  const observed = []
  const groupRequests = []

  visitor.on('request', (request) => {
    const url = request.url()

    if (/8180|\/realms\/|openid-connect|\/api\/v1\//.test(url)) {
      observed.push({
        url,
        authorization: request.headers().authorization ?? '',
      })
    }

    if (GROUPS_ROUTE.test(url)) {
      groupRequests.push(url)
    }
  })

  const callsFor = (competitionId) => groupRequests.filter((url) => url.includes(`/competitions/${competitionId}/groups`)).length
  const singlesPath = `/p/${publicId}/competitions/${singlesId}`
  const doublesPath = `/p/${publicId}/competitions/${doublesId}?modality=doubles`

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(singlesPath)
  await expect(visitor.getByRole('heading', { level: 1, name: SINGLES })).toBeVisible()
  await expect(visitor.getByRole('heading', { name: 'Reglas de juego' })).toBeVisible()
  await expect(visitor.getByRole('tab', { name: 'Resumen' })).toHaveAttribute('aria-selected', 'true')
  await expect(visitor.getByRole('heading', { name: 'Posiciones' })).toHaveCount(0)
  await expect(visitor.getByRole('heading', { name: 'Partidos' })).toHaveCount(0)
  await expect(visitor.getByText(ZONE)).toHaveCount(0)
  await expect(visitor.getByText(ANA)).toHaveCount(0)
  expect(callsFor(singlesId)).toBe(0)

  await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).focus()
  await visitor.keyboard.press('Tab')
  await expect(visitor.getByRole('button', { name: 'Más opciones' })).toBeFocused()
  await visitor.keyboard.press('Tab')
  await expect(visitor.getByRole('link', { name: 'Volver al torneo' })).toBeFocused()

  await visitor.getByRole('tab', { name: 'Grupos' }).click()
  await expect(visitor).toHaveURL(new RegExp(`section=groups&group=${zoneId}(?:&|$)`))
  await expect(visitor.getByRole('tab', { name: 'Grupos' })).toHaveAttribute('aria-selected', 'true')
  await expect(visitor.getByRole('heading', { level: 2, name: 'Fase de grupos' })).toBeVisible()
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toHaveValue(String(zoneId))
  await expect(visitor.getByText('4 jugadores · 6 partidos')).toBeVisible()
  await expect(visitor.getByText('2 cupos de clasificación')).toBeVisible()
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText(ANA)).toBeVisible()
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText(BETO)).toBeVisible()
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText('Retirado', { exact: true })).toBeVisible()
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText(DIEGO)).toBeVisible()
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText('Descalificado', { exact: true })).toBeVisible()
  await expect(visitor.getByRole('list', { name: 'Participantes' })).toHaveCount(0)
  await expect(visitor.getByText('Activo', { exact: true })).toHaveCount(0)
  await expect(visitor.getByRole('heading', { level: 3, name: 'Posiciones' })).toBeVisible()
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toBeVisible()
  expect(callsFor(singlesId)).toBe(1)

  const marked = groupRequests.length
  await visitor.getByRole('combobox', { name: 'Grupo' }).selectOption({ label: LONG_GROUP })
  await expect(visitor).toHaveURL(new RegExp(`group=${longGroupId}(?:&|$)`))
  await expect(visitor.getByRole('heading', { level: 2, name: 'Fase de grupos' })).toBeVisible()
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toHaveValue(String(longGroupId))
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toHaveAttribute('title', LONG_GROUP)
  await expect(visitor.getByText('Este grupo no tiene participantes.')).toBeVisible()
  expect(groupRequests.length).toBe(marked)

  await visitor.getByRole('tab', { name: 'Resumen' }).focus()
  await visitor.keyboard.press('Enter')
  await expect(visitor).not.toHaveURL(/section=/)
  await expect(visitor.getByRole('heading', { name: 'Reglas de juego' })).toBeVisible()
  await expect(visitor.getByRole('heading', { name: 'Posiciones' })).toHaveCount(0)
  await expect(visitor.getByRole('heading', { name: 'Partidos' })).toHaveCount(0)
  await expect(visitor.getByText(ANA)).toHaveCount(0)
  expect(groupRequests.length).toBe(marked)

  await visitor.getByRole('tab', { name: 'Grupos' }).click()
  await expect(visitor).toHaveURL(new RegExp(`group=${longGroupId}(?:&|$)`))
  await expect(visitor.getByRole('heading', { level: 2, name: 'Fase de grupos' })).toBeVisible()
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toHaveValue(String(longGroupId))
  expect(groupRequests.length).toBe(marked)

  await visitor.goBack()
  await expect(visitor.getByRole('heading', { name: 'Reglas de juego' })).toBeVisible()
  await visitor.goForward()
  await expect(visitor.getByRole('heading', { level: 2, name: 'Fase de grupos' })).toBeVisible()
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toHaveValue(String(longGroupId))
  expect(groupRequests.length).toBe(marked)

  await visitor.reload()
  await expect(visitor.getByRole('heading', { level: 2, name: 'Fase de grupos' })).toBeVisible()
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toHaveValue(String(longGroupId))
  expect(callsFor(singlesId)).toBe(2)

  await visitor.goto(`${singlesPath}?section=groups&group=${emptyGroupId}`)
  await expect(visitor.getByRole('heading', { level: 2, name: 'Fase de grupos' })).toBeVisible()
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toHaveValue(String(emptyGroupId))
  await expect(visitor.getByText('0 jugadores · 0 partidos')).toBeVisible()
  await expect(visitor.getByText('Este grupo no tiene participantes.')).toBeVisible()

  await visitor.goto(`${singlesPath}?section=groups&group=999999`)
  await expect(visitor).toHaveURL(new RegExp(`group=${zoneId}(?:&|$)`))
  await expect(visitor.getByRole('heading', { level: 2, name: 'Fase de grupos' })).toBeVisible()
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toHaveValue(String(zoneId))

  await visitor.goto(`${singlesPath}?group=${zoneId}`)
  await expect(visitor).not.toHaveURL(/group=/)
  await expect(visitor.getByRole('heading', { name: 'Reglas de juego' })).toBeVisible()

  await visitor.goto(`${singlesPath}?section=fixture&group=${zoneId}`)
  await expect(visitor).not.toHaveURL(/section=/)
  await expect(visitor).not.toHaveURL(/group=/)
  await expect(visitor.getByRole('heading', { name: 'Formato de juego' })).toBeVisible()

  await visitor.goto(`${singlesPath}?section=groups&group=0${zoneId}`)
  await expect(visitor).toHaveURL(new RegExp(`group=${zoneId}(?:&|$)`))
  await expect(visitor).not.toHaveURL(new RegExp(`group=0${zoneId}`))

  await visitor.goto(`/p/${publicId}`)
  await visitor.getByRole('button', { name: 'Dobles', exact: true }).click()
  await expect(visitor).toHaveURL(/modality=doubles/)
  await visitor.getByRole('link', { name: new RegExp(escapeRegExp(DOUBLES)) }).click()
  await expect(visitor).toHaveURL(new RegExp(`/competitions/${doublesId}\\?modality=doubles$`))
  expect(callsFor(doublesId)).toBe(0)
  await visitor.getByRole('tab', { name: 'Grupos' }).click()
  await expect(visitor).toHaveURL(new RegExp(`modality=doubles&section=groups&group=${doublesGroupId}`))
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toHaveCount(0)
  await expect(visitor.getByRole('heading', { level: 2, name: 'Parejas del mediodía' })).toBeVisible()
  await expect(visitor.getByText('2 parejas · 1 partido')).toBeVisible()
  await expect(visitor.getByText('1 cupo de clasificación')).toBeVisible()
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText(PAIR_ONE)).toBeVisible()
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText(PAIR_TWO)).toBeVisible()
  expect(callsFor(doublesId)).toBe(1)
  await visitor.getByRole('link', { name: 'Volver al torneo' }).click()
  await expect(visitor).toHaveURL(/modality=doubles/)
  await expect(visitor).not.toHaveURL(/section=/)

  await visitor.goto(`/p/${publicId}/competitions/${knockoutId}?section=groups&group=1`)
  await expect(visitor.getByRole('heading', { level: 1, name: KNOCKOUT })).toBeVisible()
  await expect(visitor.getByRole('tab', { name: 'Grupos' })).toHaveCount(0)
  await expect(visitor.getByText('Eliminación directa', { exact: true })).toBeVisible()
  await expect(visitor).not.toHaveURL(/section=/)
  await expect(visitor).not.toHaveURL(/group=/)
  expect(callsFor(knockoutId)).toBe(0)

  await visitor.goto(`/p/${publicId}/competitions/${emptyId}?section=groups&group=15`)
  await expect(visitor.getByText('Todavía no hay grupos para consultar.')).toBeVisible()
  await expect(visitor).toHaveURL(/section=groups/)
  await expect(visitor).not.toHaveURL(/group=/)
  expect(callsFor(emptyId)).toBe(1)

  await visitor.goto(`${singlesPath}?section=groups&group=${zoneId}`)
  await expect(visitor.getByRole('heading', { level: 2, name: 'Fase de grupos' })).toBeVisible()
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toHaveValue(String(zoneId))
  const beforeShots = groupRequests.length

  for (const viewport of VIEWPORTS) {
    await visitor.setViewportSize({ width: viewport.width, height: viewport.height })
    await ensureLight(visitor)
    await assertNoHorizontalOverflow(visitor)
    await shot(visitor, `${viewport.name}-light-singles`)
    await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
    await assertNoHorizontalOverflow(visitor)
    expect(await contrast(visitor, 'h1')).toBeGreaterThan(4.5)
    await shot(visitor, `${viewport.name}-dark-singles`)
    await visitor.getByRole('button', { name: 'Activar modo claro', exact: true }).click()
    expect(await contrast(visitor, 'h1')).toBeGreaterThan(4.5)
  }

  expect(groupRequests.length).toBe(beforeShots)
  await visitor.setViewportSize({ width: 360, height: 800 })
  const tabBox = await visitor.getByRole('tab', { name: 'Grupos' }).boundingBox()
  const selectBox = await visitor.getByRole('combobox', { name: 'Grupo' }).boundingBox()
  expect(tabBox?.height ?? 0).toBeGreaterThanOrEqual(44)
  expect(selectBox?.height ?? 0).toBeGreaterThanOrEqual(44)
  await visitor.getByRole('combobox', { name: 'Grupo' }).selectOption({ label: LONG_GROUP })
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '360x800-light-manual')
  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(`/p/${publicId}/competitions/${emptyId}?section=groups`)
  await expect(visitor.getByText('Todavía no hay grupos para consultar.')).toBeVisible()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-empty')
  await visitor.goto(doublesPath)
  await visitor.getByRole('tab', { name: 'Grupos' }).click()
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText(PAIR_ONE)).toBeVisible()
  await visitor.setViewportSize({ width: 390, height: 844 })
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-doubles')
  await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-dark-doubles')
  await visitor.getByRole('button', { name: 'Activar modo claro', exact: true }).click()
  await visitor.setViewportSize({ width: 1366, height: 768 })
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '1366x768-light-doubles')
  expect(groupRequests.length).toBeGreaterThan(beforeShots)
  const afterVisual = groupRequests.length

  await visitor.goto(`/p/${publicId}/competitions/${regenId}?section=groups&group=${regenGroupId}`)
  await expect(visitor.getByRole('heading', { level: 2, name: REGEN_GROUP })).toBeVisible()
  const beforeRegenerate = groupRequests.length
  await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${regenId}/groups/regenerate-random`,
    expectedStatus: 201,
    data: { groups_count: 1 },
  })
  await expect(visitor.getByRole('heading', { level: 2, name: REGEN_GROUP })).toBeVisible()
  expect(groupRequests.length).toBe(beforeRegenerate)
  await visitor.reload()
  await expect(visitor.getByRole('heading', { level: 2, name: 'Grupo A' })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 2, name: REGEN_GROUP })).toHaveCount(0)
  await expect(visitor).not.toHaveURL(new RegExp(`[?&]group=${regenGroupId}(?:&|$)`))

  await visitor.route(GROUPS_ROUTE, (route) => route.fulfill({
    status: 500,
    contentType: 'application/json',
    body: JSON.stringify({ message: 'Error' }),
  }))
  await visitor.goto(`${singlesPath}?section=groups`)
  await expect(visitor.getByRole('heading', { level: 1, name: SINGLES })).toBeVisible()
  await expect(visitor.getByRole('heading', { name: 'No se pudo completar la consulta' })).toBeVisible()
  await expect(visitor.getByText('No se pudieron consultar los grupos de esta competencia.')).toBeVisible()
  await expect(visitor.getByRole('heading', { name: 'Sin conexión' })).toHaveCount(0)
  await expect(visitor.getByRole('button', { name: 'Reintentar' })).toBeVisible()
  await visitor.unroute(GROUPS_ROUTE)
  await visitor.getByRole('button', { name: 'Reintentar' }).click()
  await expect(visitor.getByRole('heading', { level: 2, name: 'Fase de grupos' })).toBeVisible()
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toHaveValue(String(zoneId))

  await visitor.route(GROUPS_ROUTE, (route) => route.fulfill({
    status: 429,
    contentType: 'application/json',
    body: JSON.stringify({ message: 'Too Many Attempts.' }),
  }))
  await visitor.goto(`${singlesPath}?section=groups`)
  await expect(visitor.getByRole('heading', { level: 1, name: SINGLES })).toBeVisible()
  await expect(visitor.getByRole('heading', { name: 'Demasiadas consultas' })).toBeVisible()
  await expect(visitor.getByText('Esperá un momento e intentá de nuevo.')).toBeVisible()
  await visitor.unroute(GROUPS_ROUTE)

  await visitor.route(GROUPS_ROUTE, (route) => route.fulfill({
    status: 404,
    contentType: 'application/json',
    body: JSON.stringify({ message: COMPETITION_UNAVAILABLE }),
  }))
  await visitor.goto(`${singlesPath}?section=groups`)
  await expect(visitor.getByText(COMPETITION_UNAVAILABLE)).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 1, name: SINGLES })).toHaveCount(0)
  await expect(visitor.getByText(ANA)).toHaveCount(0)
  await expect(visitor.getByRole('link', { name: 'Volver al torneo' })).toBeVisible()
  await expect(visitor.getByText(TOURNAMENT)).toBeVisible()
  await visitor.unroute(GROUPS_ROUTE)

  expect(groupRequests.length).toBeGreaterThan(afterVisual)
  expect(observed.some((entry) => /\/realms\/|openid-connect|\/api\/v1\/me/.test(entry.url))).toBe(false)
  expect(observed.length).toBeGreaterThan(0)

  for (const entry of observed) {
    expect(entry.url).toContain('/api/v1/public/')
    expect(entry.authorization).toBe('')
  }

  await publishReview(REVIEW_DIR)
  await anonymous.close()
})
