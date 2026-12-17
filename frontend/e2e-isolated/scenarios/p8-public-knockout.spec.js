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
const REVIEW_DIR = '/home/charss/tdm-review/pub-005d-ui'
const TOURNAMENT = 'Copa pública de eliminatorias'
const GROUPS = 'Singles con grupos y llave'
const DIRECT = 'Singles de eliminación directa'
const BYE = 'Singles con pase directo'
const DONE = 'Singles finalizada'
const DOUBLES = 'Dobles con nombres largos'
const EMPTY = 'Singles sin llave'
const PAIR = 'Valentina Fernández del Valle / Martina Alonso de los Ríos'
const BRACKET_ROUTE = /\/api\/v1\/public\/tournaments\/[^/]+\/competitions\/\d+\/bracket(?:\?|$)/
const GROUPS_ROUTE = /\/api\/v1\/public\/tournaments\/[^/]+\/competitions\/\d+\/groups(?:\?|$)/
const UNAVAILABLE = 'La llave eliminatoria todavía no está disponible.'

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
    const scroller = document.querySelector('[data-round-scroller]')
    const offenders = []

    for (const el of document.body.querySelectorAll('*')) {
      if (scroller && el !== scroller && scroller.contains(el)) {
        continue
      }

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
    ['390x844-light-quarters.png', '01-mobile-light-quarters.png'],
    ['390x844-dark-doubles.png', '02-mobile-dark-doubles.png'],
    ['360x800-light-bye.png', '03-mobile-bye.png'],
    ['390x844-light-origin.png', '04-mobile-origin.png'],
    ['1366x768-light-final.png', '05-desktop-light-final.png'],
    ['1920x1080-dark-quarters.png', '06-desktop-dark-quarters.png'],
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
    fit("390x844-light-quarters.png", 390),
    fit("390x844-dark-doubles.png", 390),
], f"{summary}/mobile-review.png")
row([
    fit("1366x768-light-final.png", 680),
    fit("1366x768-dark-quarters.png", 680),
], f"{summary}/desktop-review.png")
`, REVIEW_DIR, summary])
}

test('P8: eliminatorias públicas', async ({ page, browser }) => {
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
        format: 'knockout_direct',
        points_per_set: 11,
        qualified_per_group: 2,
        group_stage_best_of: 1,
        knockout_stage_best_of: 1,
        semifinal_best_of: 1,
        final_best_of: 1,
        third_place_mode: 'none',
        ...extra,
      },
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

  const register = async (competitionId, playerId) => {
    await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${competitionId}/registrations`,
      expectedStatus: 201,
      data: { player_id: playerId },
    })
  }

  const finish = async (game, scores) => {
    for (const [index, score] of scores.entries()) {
      await apiRequest(page, {
        method: 'POST',
        path: `/games/${game.id}/sets`,
        expectedStatus: 200,
        data: {
          set_number: index + 1,
          player1_score: score[0],
          player2_score: score[1],
        },
      })
    }
  }

  const bracketOf = async (competitionId) => {
    const response = await apiRequest(page, {
      path: `/competitions/${competitionId}/bracket`,
      expectedStatus: 200,
    })

    return response.body.data
  }

  const groupsId = await createCompetition(GROUPS, 'singles', {
    format: 'groups_knockout',
    third_place_mode: 'none',
  })
  const directId = await createCompetition(DIRECT, 'singles', {
    knockout_stage_best_of: 7,
    third_place_mode: 'playoff',
  })
  const byeId = await createCompetition(BYE, 'singles', { third_place_mode: 'playoff' })
  const doneId = await createCompetition(DONE, 'singles', { third_place_mode: 'playoff' })
  const doublesId = await createCompetition(DOUBLES, 'doubles', { third_place_mode: 'shared' })
  const emptyId = await createCompetition(EMPTY, 'singles', { third_place_mode: 'playoff' })

  const ana = await createPlayer('Ana', 'García')
  const beto = await createPlayer('Beto', 'López')
  const carla = await createPlayer('Carla', 'Díaz')
  const diego = await createPlayer('Diego', 'Suárez')

  for (const playerId of [ana, beto, carla, diego]) {
    await register(groupsId, playerId)
  }

  const groupA = await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${groupsId}/groups`,
    expectedStatus: 201,
    data: { name: 'Grupo A' },
  })
  const groupB = await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${groupsId}/groups`,
    expectedStatus: 201,
    data: { name: 'Grupo B' },
  })

  for (const playerId of [ana, beto]) {
    await apiRequest(page, {
      method: 'POST',
      path: `/groups/${groupA.body.data.id}/players`,
      expectedStatus: 201,
      data: { player_id: playerId },
    })
  }

  for (const playerId of [carla, diego]) {
    await apiRequest(page, {
      method: 'POST',
      path: `/groups/${groupB.body.data.id}/players`,
      expectedStatus: 201,
      data: { player_id: playerId },
    })
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/groups/${groupA.body.data.id}/round-robin-games`,
    expectedStatus: 201,
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/groups/${groupB.body.data.id}/round-robin-games`,
    expectedStatus: 201,
  })

  const groupGames = await apiRequest(page, {
    path: `/competitions/${groupsId}/games`,
    expectedStatus: 200,
  })

  for (const game of groupGames.body.data) {
    await finish(game, [[11, 0]])
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${groupsId}/bracket`,
    expectedStatus: 201,
    data: {},
  })

  const directPlayers = []

  for (let index = 1; index <= 16; index += 1) {
    const playerId = await createPlayer(`P${String(index).padStart(2, '0')}`, 'Directo')
    directPlayers.push(playerId)
    await register(directId, playerId)
  }

  const directBracket = await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${directId}/bracket`,
    expectedStatus: 201,
    data: {},
  })
  const quarter = (directBracket.body.data.games ?? []).find((game) => game.bracket_round === 1 && game.is_bye === false)

  expect(quarter?.id).toBeTruthy()
  expect(quarter.best_of).toBe(7)
  await finish(quarter, [[11, 9], [11, 7], [9, 11], [11, 6], [11, 4]])

  for (const playerId of [ana, beto, carla]) {
    await register(byeId, playerId)
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${byeId}/bracket`,
    expectedStatus: 201,
    data: {},
  })

  for (const playerId of [ana, beto, carla, diego]) {
    await register(doneId, playerId)
  }

  const doneCreated = await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${doneId}/bracket`,
    expectedStatus: 201,
    data: {},
  })

  for (const game of (doneCreated.body.data.games ?? []).filter((item) => item.bracket_round === 1 && item.is_bye === false)) {
    await finish(game, [[11, 0]])
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/brackets/${doneCreated.body.data.id}/next-round`,
    expectedStatus: 201,
  })

  const doneBracket = await bracketOf(doneId)
  const finalGame = (doneBracket.games ?? []).find((game) => game.bracket_purpose === 'main' && game.bracket_round === 2)
  const thirdGame = (doneBracket.games ?? []).find((game) => game.bracket_purpose === 'third_place')

  expect(finalGame?.id).toBeTruthy()
  expect(thirdGame?.id).toBeTruthy()
  await finish(finalGame, [[11, 8]])
  await finish(thirdGame, [[11, 5]])

  const valentina = await createPlayer('Valentina', 'Fernández del Valle')
  const martina = await createPlayer('Martina', 'Alonso de los Ríos')
  const sofia = await createPlayer('Sofía', 'Benítez')
  const lucia = await createPlayer('Lucía', 'Castro')

  for (const pair of [[valentina, martina], [sofia, lucia]]) {
    await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${doublesId}/registrations`,
      expectedStatus: 201,
      data: { player_ids: pair },
    })
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${doublesId}/bracket`,
    expectedStatus: 201,
    data: {},
  })

  await register(emptyId, ana)
  await register(emptyId, beto)
  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${tournamentId}/publish`,
    expectedStatus: 200,
  })

  const anonymous = await browser.newContext({ baseURL: process.env.E2E_BASE_URL })
  await anonymous.addInitScript(() => localStorage.setItem('theme', 'light'))
  const visitor = await anonymous.newPage()
  const observed = []
  const bracketRequests = []
  const groupRequests = []

  visitor.on('request', (request) => {
    const url = request.url()

    if (/8180|\/realms\/|openid-connect|\/api\/v1\//.test(url)) {
      observed.push({
        url,
        authorization: request.headers().authorization ?? '',
      })
    }

    if (BRACKET_ROUTE.test(url)) {
      bracketRequests.push(url)
    }

    if (GROUPS_ROUTE.test(url)) {
      groupRequests.push(url)
    }
  })

  const calls = (list, competitionId) => list.filter((url) => url.includes(`/competitions/${competitionId}/`)).length
  const groupsPath = `/p/${publicId}/competitions/${groupsId}?modality=singles`
  const directPath = `/p/${publicId}/competitions/${directId}`

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(groupsPath)
  await expect(visitor.getByRole('heading', { level: 1, name: GROUPS })).toBeVisible()
  await expect(visitor.getByRole('tab', { name: 'Resumen' })).toHaveAttribute('aria-selected', 'true')
  await expect(visitor.getByRole('tab', { name: 'Grupos' })).toBeVisible()
  await expect(visitor.getByRole('tab', { name: 'Eliminatorias' })).toBeVisible()
  await expect(visitor.getByRole('heading', { name: 'Reglas de juego' })).toBeVisible()
  expect(calls(bracketRequests, groupsId)).toBe(0)
  expect(calls(groupRequests, groupsId)).toBe(0)

  await visitor.getByRole('tab', { name: 'Eliminatorias' }).click()
  await expect(visitor).toHaveURL(/section=knockout&round=1(?:&|$)/)
  await expect(visitor.getByRole('tab', { name: 'Eliminatorias' })).toHaveAttribute('aria-selected', 'true')
  await expect(visitor.getByRole('heading', { level: 2, name: 'Eliminatorias' })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 3, name: 'Semifinal' })).toBeVisible()
  await expect(visitor.getByText('1.º · Grupo A')).toBeVisible()
  await expect(visitor.getByText('2.º · Grupo A')).toBeVisible()
  await expect(visitor.getByText('1.º · Grupo B')).toBeVisible()
  expect(calls(bracketRequests, groupsId)).toBe(1)
  expect(calls(groupRequests, groupsId)).toBe(0)

  await visitor.getByRole('tab', { name: 'Final', exact: true }).click()
  await expect(visitor).toHaveURL(/section=knockout&round=2(?:&|$)/)
  await expect(visitor.getByText('Proyectado').first()).toBeVisible()
  await expect(visitor.getByText('Ganador de semifinal · Partido 1')).toBeVisible()
  await expect(visitor.getByText('Ganador de semifinal · Partido 2')).toBeVisible()
  await expect(visitor.getByRole('heading', { name: 'Tercer puesto' })).toHaveCount(0)
  await expect(visitor.getByText('Sets:')).toHaveCount(0)
  expect(calls(bracketRequests, groupsId)).toBe(1)

  await visitor.getByRole('tab', { name: 'Resumen' }).click()
  await expect(visitor).toHaveURL(new RegExp(`/competitions/${groupsId}\\?modality=singles$`))
  await expect(visitor.getByRole('heading', { name: 'Reglas de juego' })).toBeVisible()
  expect(calls(bracketRequests, groupsId)).toBe(1)

  await visitor.getByRole('tab', { name: 'Eliminatorias' }).click()
  await expect(visitor).toHaveURL(/section=knockout&round=1(?:&|$)/)
  await expect(visitor.getByText('1.º · Grupo A')).toBeVisible()
  expect(calls(bracketRequests, groupsId)).toBe(1)

  await visitor.goBack()
  await expect(visitor.getByRole('heading', { name: 'Reglas de juego' })).toBeVisible()
  await visitor.goForward()
  await expect(visitor).toHaveURL(/section=knockout&round=1(?:&|$)/)
  await expect(visitor.getByText('1.º · Grupo A')).toBeVisible()
  expect(calls(bracketRequests, groupsId)).toBe(1)

  await visitor.reload()
  await expect(visitor.getByText('1.º · Grupo A')).toBeVisible()
  expect(calls(bracketRequests, groupsId)).toBe(2)

  await visitor.goto(`${groupsPath}&section=knockout&round=9`)
  await expect(visitor).toHaveURL(/round=1(?:&|$)/)
  await visitor.goto(`${groupsPath}&section=knockout&round=02`)
  await expect(visitor).toHaveURL(/round=1(?:&|$)/)
  await expect(visitor).not.toHaveURL(/round=02/)
  expect(calls(bracketRequests, groupsId)).toBe(4)

  await visitor.getByRole('tab', { name: 'Grupos' }).click()
  await expect(visitor).toHaveURL(/section=groups&group=/)
  await expect(visitor).not.toHaveURL(/round=/)
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText('Ana García')).toBeVisible()
  expect(calls(groupRequests, groupsId)).toBe(1)
  expect(calls(bracketRequests, groupsId)).toBe(4)

  await visitor.getByRole('link', { name: 'Volver al torneo' }).click()
  await expect(visitor).toHaveURL(/modality=singles/)
  await expect(visitor).not.toHaveURL(/section=/)

  await visitor.goto(directPath)
  await expect(visitor.getByRole('heading', { level: 1, name: DIRECT })).toBeVisible()
  await expect(visitor.getByRole('tab', { name: 'Grupos' })).toHaveCount(0)
  await expect(visitor.getByRole('tab', { name: 'Eliminatorias' })).toBeVisible()
  expect(calls(bracketRequests, directId)).toBe(0)

  await visitor.getByRole('tab', { name: 'Eliminatorias' }).click()
  await expect(visitor).toHaveURL(/section=knockout&round=1(?:&|$)/)
  await expect(visitor.getByRole('heading', { name: '8vos de final' })).toBeVisible()
  await expect(visitor.getByRole('tab', { name: 'Cuartos de final' })).toBeVisible()
  await expect(visitor.getByText('1.º ·')).toHaveCount(0)

  const finished = visitor.locator('li').filter({ hasText: 'Finalizado' }).first()
  const finishedText = await finished.innerText()
  const scoreAt = (score) => finishedText.indexOf(score)

  expect(scoreAt('11-9')).toBeGreaterThan(-1)
  expect(scoreAt('9-11')).toBeGreaterThan(scoreAt('11-9'))
  expect(scoreAt('11-4')).toBeGreaterThan(scoreAt('9-11'))
  await expect(finished).toContainText('Ganó')
  await expect(finished).toContainText('Mejor de 7 sets')
  await expect(visitor.getByText('Proyectado')).toHaveCount(0)
  expect(calls(bracketRequests, directId)).toBe(1)

  await visitor.getByRole('tab', { name: 'Eliminatorias' }).focus()
  await visitor.keyboard.press('Tab')
  const roundTab = visitor.getByRole('tab', { name: '8vos de final', exact: true })
  await expect(roundTab).toBeFocused()
  expect(await roundTab.evaluate((element) => getComputedStyle(element).boxShadow)).not.toBe('none')
  expect((await roundTab.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
  await visitor.getByRole('tab', { name: 'Semifinal', exact: true }).click()
  await expect(visitor).toHaveURL(/round=3(?:&|$)/)
  await expect(visitor.getByText('Proyectado').first()).toBeVisible()
  expect(calls(bracketRequests, directId)).toBe(1)

  await visitor.goto(`${directPath}?section=knockout&round=4`)
  await expect(visitor).toHaveURL(/round=4(?:&|$)/)
  await expect(visitor.getByRole('heading', { level: 3, name: 'Final', exact: true })).toBeVisible()
  await expect(visitor.getByText('Ganador de semifinal · Partido 1')).toBeVisible()
  await expect(visitor.getByText('Ganador de semifinal · Partido 2')).toBeVisible()
  await expect(visitor.getByRole('heading', { name: 'Tercer puesto' })).toBeVisible()
  await expect(visitor.getByText('Perdedor de semifinal · Partido 1')).toBeVisible()
  await expect(visitor.getByText('Perdedor de semifinal · Partido 2')).toBeVisible()
  await expect(visitor.getByText('Proyectado').first()).toBeVisible()
  await expect(visitor.getByText('Sets:')).toHaveCount(0)
  expect(calls(bracketRequests, directId)).toBe(2)

  await visitor.getByRole('tab', { name: 'Cuartos de final' }).click()
  await expect(visitor).toHaveURL(/round=2(?:&|$)/)
  await expect(visitor.getByRole('heading', { name: 'Tercer puesto' })).toHaveCount(0)
  expect(calls(bracketRequests, directId)).toBe(2)

  await visitor.goto(`${directPath}?section=knockout&round=99`)
  await expect(visitor).toHaveURL(/round=1(?:&|$)/)
  expect(calls(bracketRequests, directId)).toBe(3)
  await visitor.reload()
  await expect(visitor.getByRole('heading', { name: '8vos de final' })).toBeVisible()
  expect(calls(bracketRequests, directId)).toBe(4)

  await visitor.setViewportSize({ width: 360, height: 800 })
  await visitor.goto(`/p/${publicId}/competitions/${byeId}?section=knockout`)
  const byeCardEarly = visitor.locator('li').filter({ hasText: 'Pase directo' })
  await expect(byeCardEarly).toBeVisible()
  await expect(visitor.getByText('Cargando eliminatorias...')).toHaveCount(0)
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '360x800-light-bye')
  const byeCard = visitor.locator('li').filter({ hasText: 'Pase directo' })
  await expect(byeCard).toContainText('Ganó')
  await expect(byeCard).not.toContainText('Sets:')
  await expect(byeCard).not.toContainText('Mejor de')
  await expect(visitor.getByText('1.º ·')).toHaveCount(0)
  await visitor.getByRole('tab', { name: 'Final', exact: true }).click()
  await expect(visitor.getByRole('heading', { name: 'Tercer puesto' })).toHaveCount(0)
  await expect(visitor.getByText('Proyectado').first()).toBeVisible()

  await visitor.goto(`/p/${publicId}/competitions/${emptyId}?section=knockout&round=2`)
  await expect(visitor.getByRole('heading', { level: 1, name: EMPTY })).toBeVisible()
  await expect(visitor.getByText(UNAVAILABLE)).toBeVisible()
  await expect(visitor).toHaveURL(/section=knockout/)
  await expect(visitor).not.toHaveURL(/round=/)
  await expect(visitor.getByRole('tab', { name: 'Grupos' })).toHaveCount(0)
  await expect(visitor.getByText('P01 Directo')).toHaveCount(0)

  await visitor.goto(`/p/${publicId}/competitions/${doneId}?section=knockout`)
  await expect(visitor.getByText('Finalizada', { exact: true })).toBeVisible()
  await expect(visitor).toHaveURL(/round=2(?:&|$)/)
  await expect(visitor.getByRole('heading', { level: 3, name: 'Final', exact: true })).toBeVisible()
  await expect(visitor.getByText('11-8')).toBeVisible()
  await expect(visitor.getByRole('heading', { name: 'Tercer puesto' })).toBeVisible()
  await expect(visitor.getByText('11-5')).toBeVisible()
  await expect(visitor.getByText('Ganó').first()).toBeVisible()
  await expect(visitor.getByText('Proyectado')).toHaveCount(0)

  await visitor.goto(`/p/${publicId}/competitions/${doublesId}?modality=doubles&section=knockout`)
  await expect(visitor.getByText(PAIR)).toBeVisible()
  await expect(visitor.getByRole('tablist', { name: 'Rondas' })).toHaveCount(0)
  await expect(visitor.getByRole('heading', { level: 3, name: 'Final', exact: true })).toBeVisible()
  await visitor.getByRole('link', { name: 'Volver al torneo' }).click()
  await expect(visitor).toHaveURL(/modality=doubles/)
  await expect(visitor).not.toHaveURL(/section=/)

  await visitor.goto(`${directPath}?section=knockout&round=1`)
  await expect(visitor.getByRole('heading', { name: '8vos de final' })).toBeVisible()

  for (const viewport of VIEWPORTS) {
    await visitor.setViewportSize({ width: viewport.width, height: viewport.height })
    await ensureLight(visitor)
    await assertNoHorizontalOverflow(visitor)
    await shot(visitor, `${viewport.name}-light-quarters`)
    await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
    await assertNoHorizontalOverflow(visitor)
    expect(await contrast(visitor, 'h1')).toBeGreaterThan(4.5)
    await shot(visitor, `${viewport.name}-dark-quarters`)
    await visitor.getByRole('button', { name: 'Activar modo claro', exact: true }).click()
    expect(await contrast(visitor, 'h1')).toBeGreaterThan(4.5)
  }

  await visitor.setViewportSize({ width: 360, height: 800 })
  expect((await visitor.getByRole('tab', { name: 'Eliminatorias' }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(`${groupsPath}&section=knockout&round=1`)
  await expect(visitor.getByText('1.º · Grupo A')).toBeVisible()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-origin')
  await visitor.goto(`/p/${publicId}/competitions/${emptyId}?section=knockout`)
  await expect(visitor.getByText(UNAVAILABLE)).toBeVisible()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-empty')
  await visitor.goto(`/p/${publicId}/competitions/${doublesId}?modality=doubles&section=knockout`)
  await expect(visitor.getByText(PAIR)).toBeVisible()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-doubles')
  await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-dark-doubles')

  await visitor.setViewportSize({ width: 1366, height: 768 })
  await ensureLight(visitor)
  await visitor.goto(`/p/${publicId}/competitions/${doneId}?section=knockout&round=2`)
  await expect(visitor.getByText('11-8')).toBeVisible()
  await expect(visitor.getByRole('heading', { name: 'Tercer puesto' })).toBeVisible()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '1366x768-light-final')

  expect(observed.some((entry) => /\/realms\/|openid-connect|\/api\/v1\/me/.test(entry.url))).toBe(false)
  expect(observed.length).toBeGreaterThan(0)

  for (const entry of observed) {
    expect(entry.url).toContain('/api/v1/public/')
    expect(entry.authorization).toBe('')
  }

  await publishReview(REVIEW_DIR)
  await anonymous.close()
})
