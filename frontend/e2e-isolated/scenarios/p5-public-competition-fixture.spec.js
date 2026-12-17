import { execFile } from 'node:child_process'
import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { expect, test } from '../support/fixture.js'
import { apiRequest } from '../support/apiSession.js'
import { loginAsRole } from '../support/roleAuth.js'
import { DEFAULT_LOCATION, executionDate } from '../support/ui.js'

test.use({ video: 'off' })

const exec = promisify(execFile)
const REVIEW_DIR = process.env.PUB004E_REVIEW_DIR || '/home/charss/tdm-review/pub-004e-ui'
const TOURNAMENT = 'Copa pública de fixture'
const SINGLES = 'Singles con fixture público'
const DOUBLES = 'Dobles con parejas de nombre extenso para el celular'
const SEVEN = 'Singles al mejor de siete'
const ZONE = 'Zona de juego'
const EMPTY_GROUP = 'Sin cruces'
const SEVEN_GROUP = 'Zona de siete'
const DOUBLES_GROUP = 'Parejas del mediodía'
const ANA = 'Ana Fernández del Valle'
const BETO = 'Beto López'
const CIRO = 'Ciro Rival'
const DIEGO = 'Diego Suárez'
const NORA = 'Nora Sola'
const PAIR_ONE = 'Valentina Fernández del Valle / Martina Alonso de los Ríos'
const PAIR_TWO = 'Sofía Benítez / Lucía Castro'
const RULES_3 = 'Mejor de 3 sets'
const RULES_7 = 'Mejor de 7 sets'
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
    ['390x844-light-best-of-seven.png', '03-mobile-best-of-seven.png'],
    ['360x800-light-empty.png', '04-mobile-empty.png'],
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
    fit("390x844-light-best-of-seven.png", 390),
], f"{summary}/mobile-review.png")
row([
    fit("1366x768-light-singles.png", 680),
    fit("1366x768-dark-singles.png", 680),
], f"{summary}/desktop-review.png")
`, REVIEW_DIR, summary])
}

test('P5: fixture y resultados públicos de un grupo', async ({ page, browser }) => {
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

  const createCompetition = async (name, type, bestOf) => {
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
        group_stage_best_of: bestOf,
        knockout_stage_best_of: 5,
        semifinal_best_of: 5,
        final_best_of: bestOf,
        third_place_mode: 'shared',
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

  const singlesId = await createCompetition(SINGLES, 'singles', 3)
  const doublesId = await createCompetition(DOUBLES, 'doubles', 3)
  const sevenId = await createCompetition(SEVEN, 'singles', 7)
  const zoneId = await createGroup(singlesId, ZONE)
  const emptyGroupId = await createGroup(singlesId, EMPTY_GROUP)

  const ana = await createPlayer('Ana', 'Fernández del Valle')
  const beto = await createPlayer('Beto', 'López')
  const ciro = await createPlayer('Ciro', 'Rival')
  const diego = await createPlayer('Diego', 'Suárez')
  const nora = await createPlayer('Nora', 'Sola')

  for (const playerId of [ana, beto, ciro, diego]) {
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
    path: `/competitions/${singlesId}/registrations`,
    expectedStatus: 201,
    data: { player_id: nora },
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/groups/${emptyGroupId}/players`,
    expectedStatus: 201,
    data: { player_id: nora },
  })

  await apiRequest(page, {
    method: 'POST',
    path: `/groups/${zoneId}/round-robin-games`,
    expectedStatus: 201,
  })

  const listed = await apiRequest(page, {
    path: `/competitions/${singlesId}/games`,
    expectedStatus: 200,
  })
  const zoneGames = listed.body.data.filter((game) => game.group_id === zoneId)

  const between = (left, right) => {
    const game = zoneGames.find((item) => {
      const names = [item.player1?.first_name, item.player2?.first_name]

      return names.includes(left) && names.includes(right)
    })

    expect(game?.id, `${left} vs ${right}`).toBeTruthy()

    return game
  }

  const recordSet = async (game, winnerFirst, win, lose, setNumber) => {
    const winnerIsEntry1 = game.player1.first_name === winnerFirst
    const player1Score = winnerIsEntry1 ? win : lose
    const player2Score = winnerIsEntry1 ? lose : win

    await apiRequest(page, {
      method: 'POST',
      path: `/games/${game.id}/sets`,
      expectedStatus: 200,
      data: { set_number: setNumber, player1_score: player1Score, player2_score: player2Score },
    })

    return `${player1Score}-${player2Score}`
  }

  const anaCiro = between('Ana', 'Ciro')
  const ciroDiego = between('Ciro', 'Diego')
  const betoDiego = between('Beto', 'Diego')
  const finishedPoints = [
    await recordSet(anaCiro, 'Ana', 11, 8, 1),
    await recordSet(anaCiro, 'Ana', 11, 6, 2),
  ]
  const livePoints = await recordSet(ciroDiego, 'Ciro', 11, 7, 1)
  const mismatchPoints = await recordSet(betoDiego, 'Beto', 11, 4, 1)

  await apiRequest(page, {
    method: 'POST',
    path: `/groups/${zoneId}/player-status`,
    expectedStatus: 201,
    data: { player_id: beto, status: 'withdrawn' },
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

  const doublesGroupId = await createGroup(doublesId, DOUBLES_GROUP)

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
  const doublesListed = await apiRequest(page, {
    path: `/competitions/${doublesId}/games`,
    expectedStatus: 200,
  })
  const doublesGame = doublesListed.body.data.find((game) => game.group_id === doublesGroupId)

  expect(doublesGame?.id).toBeTruthy()
  await apiRequest(page, {
    method: 'POST',
    path: `/games/${doublesGame.id}/sets`,
    expectedStatus: 200,
    data: { set_number: 1, player1_score: 11, player2_score: 9 },
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/games/${doublesGame.id}/sets`,
    expectedStatus: 200,
    data: { set_number: 2, player1_score: 18, player2_score: 16 },
  })

  const sevenGroupId = await createGroup(sevenId, SEVEN_GROUP)
  const sevenAna = await createPlayer('Elena', 'Siete')
  const sevenBeto = await createPlayer('Fabián', 'Sets')

  for (const playerId of [sevenAna, sevenBeto]) {
    await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${sevenId}/registrations`,
      expectedStatus: 201,
      data: { player_id: playerId },
    })
    await apiRequest(page, {
      method: 'POST',
      path: `/groups/${sevenGroupId}/players`,
      expectedStatus: 201,
      data: { player_id: playerId },
    })
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/groups/${sevenGroupId}/round-robin-games`,
    expectedStatus: 201,
  })
  const sevenListed = await apiRequest(page, {
    path: `/competitions/${sevenId}/games`,
    expectedStatus: 200,
  })
  const sevenGame = sevenListed.body.data.find((game) => game.group_id === sevenGroupId)

  expect(sevenGame?.id).toBeTruthy()
  const sevenSets = [
    [9, 11],
    [11, 8],
    [7, 11],
    [11, 6],
    [6, 11],
    [18, 16],
    [21, 19],
  ]

  for (const [index, scores] of sevenSets.entries()) {
    await apiRequest(page, {
      method: 'POST',
      path: `/games/${sevenGame.id}/sets`,
      expectedStatus: 200,
      data: { set_number: index + 1, player1_score: scores[0], player2_score: scores[1] },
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
  const groupRequests = []

  visitor.on('request', (request) => {
    if (GROUPS_ROUTE.test(request.url())) {
      groupRequests.push(request.url())
    }
  })

  const callsFor = (competitionId) => groupRequests.filter((url) => url.includes(`/competitions/${competitionId}/groups`)).length
  const singlesPath = `/p/${publicId}/competitions/${singlesId}`

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(`${singlesPath}?section=groups&group=${zoneId}`)
  await expect(visitor.getByRole('heading', { level: 2, name: 'Fase de grupos' })).toBeVisible()
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toHaveValue(String(zoneId))
  await expect(visitor.getByRole('heading', { level: 3, name: 'Partidos' })).toBeVisible()
  const roundHeadings = await visitor.getByRole('heading', { level: 4 }).allTextContents()
  const roundNumbers = roundHeadings.map((label) => Number(/^Ronda (\d+)$/.exec(label)?.[1]))

  expect(roundHeadings.length).toBeGreaterThan(1)
  expect(roundNumbers.every((number, index) => number > (roundNumbers[index - 1] ?? 0))).toBe(true)
  await expect(visitor.getByText('Partido 1').first()).toBeVisible()
  await expect(visitor.getByText('Partido 2').first()).toBeVisible()
  await expect(visitor.getByText(RULES_3)).toHaveCount(1)
  await expect(visitor.getByText('Pendiente', { exact: true })).toHaveCount(1)
  await expect(visitor.getByText('En juego', { exact: true })).toHaveCount(1)
  await expect(visitor.getByText('Sin sets registrados')).toHaveCount(2)
  await expect(visitor.getByText('Ganó', { exact: true })).toHaveCount(4)
  await expect(visitor.getByText('2-0')).toHaveCount(0)
  await expect(visitor.getByText('3-0')).toHaveCount(0)
  await expect(visitor.getByText('walkover')).toHaveCount(0)
  await expect(visitor.getByRole('heading', { level: 3, name: 'Posiciones' })).toBeVisible()
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText(BETO)).toBeVisible()
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText('Retirado', { exact: true })).toBeVisible()

  for (const points of [...finishedPoints, livePoints, mismatchPoints]) {
    await expect(visitor.getByText(points, { exact: true }).first()).toBeVisible()
  }

  const mismatch = visitor.locator('li', { hasText: mismatchPoints })
  const mismatchSides = mismatch.locator('.grid')
  const mismatchText = [await mismatchSides.nth(0).innerText(), await mismatchSides.nth(1).innerText()]
  const diegoRow = mismatchText.find((text) => text.includes('Diego'))
  const betoRow = mismatchText.find((text) => text.includes('Beto'))

  expect(diegoRow).toContain('Ganó')
  expect(betoRow).not.toContain('Ganó')
  expect(betoRow).toMatch(/\b1\b/)
  expect(diegoRow).toMatch(/\b0\b/)

  const closed = visitor.locator('li', { hasText: 'Sin sets registrados' }).first()
  await expect(closed.getByText('Ganó', { exact: true })).toBeVisible()
  await expect(closed.getByText('Sets:')).toHaveCount(0)

  const pending = visitor.locator('li', { hasText: 'Pendiente' })
  await expect(pending.getByText('Sets:')).toHaveCount(0)
  await expect(pending.getByText('Ganó')).toHaveCount(0)

  const playing = visitor.locator('li', { hasText: 'En juego' })
  await expect(playing.getByText(livePoints, { exact: true })).toBeVisible()
  await expect(playing.getByText('Ganó')).toHaveCount(0)

  expect(callsFor(singlesId)).toBe(1)
  const marked = groupRequests.length
  await visitor.getByRole('combobox', { name: 'Grupo' }).selectOption({ label: EMPTY_GROUP })
  await expect(visitor.getByRole('heading', { level: 2, name: 'Fase de grupos' })).toBeVisible()
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toHaveValue(String(emptyGroupId))
  await expect(visitor.getByText('Todavía no hay partidos para consultar.')).toBeVisible()
  await expect(visitor.getByText('Este grupo no tiene participantes.')).toHaveCount(0)
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText(NORA)).toBeVisible()
  expect(groupRequests.length).toBe(marked)

  await visitor.getByRole('combobox', { name: 'Grupo' }).selectOption({ label: ZONE })
  await expect(visitor.getByRole('heading', { level: 4, name: 'Ronda 1' })).toBeVisible()
  expect(groupRequests.length).toBe(marked)

  await visitor.reload()
  await expect(visitor.getByRole('heading', { level: 4, name: 'Ronda 1' })).toBeVisible()
  await expect(visitor.getByText(finishedPoints[0], { exact: true }).first()).toBeVisible()
  expect(callsFor(singlesId)).toBe(2)

  await visitor.goto(`${singlesPath}?section=groups&group=${zoneId}`)
  await expect(visitor).toHaveURL(new RegExp(`section=groups&group=${zoneId}(?:&|$)`))
  await expect(visitor.getByText('Sin sets registrados').first()).toBeVisible()

  await visitor.setViewportSize({ width: 360, height: 800 })
  await ensureLight(visitor)
  await assertNoHorizontalOverflow(visitor)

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

  await visitor.setViewportSize({ width: 360, height: 800 })
  await visitor.getByRole('combobox', { name: 'Grupo' }).selectOption({ label: EMPTY_GROUP })
  await expect(visitor.getByText('Todavía no hay partidos para consultar.')).toBeVisible()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '360x800-light-empty')

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(`/p/${publicId}/competitions/${doublesId}?section=groups`)
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText(PAIR_ONE)).toBeVisible()
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText(PAIR_TWO)).toBeVisible()
  await expect(visitor.getByText('11-9', { exact: true })).toBeVisible()
  await expect(visitor.getByText('18-16', { exact: true })).toBeVisible()
  await expect(visitor.getByText('Ganó', { exact: true })).toHaveCount(1)
  await expect(visitor.getByText(RULES_3)).toHaveCount(1)
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-doubles')
  await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-dark-doubles')
  await visitor.setViewportSize({ width: 1366, height: 768 })
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '1366x768-dark-doubles')
  await visitor.getByRole('button', { name: 'Activar modo claro', exact: true }).click()
  await shot(visitor, '1366x768-light-doubles')

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(`/p/${publicId}/competitions/${sevenId}?section=groups`)
  await expect(visitor.getByText(RULES_7)).toHaveCount(1)
  await expect(visitor.getByText('18-16', { exact: true })).toBeVisible()
  await expect(visitor.getByText('21-19', { exact: true })).toBeVisible()
  await expect(visitor.getByText('Ganó', { exact: true })).toHaveCount(1)
  await expect(visitor.getByRole('heading', { level: 4, name: 'Ronda 1' })).toBeVisible()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-best-of-seven')
  await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-dark-best-of-seven')
  await visitor.setViewportSize({ width: 1366, height: 768 })
  await ensureLight(visitor)
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '1366x768-light-best-of-seven')

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(`${singlesPath}?section=groups&group=${zoneId}`)
  await expect(visitor.getByRole('heading', { level: 2, name: 'Fase de grupos' })).toBeVisible()
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toHaveValue(String(zoneId))
  const beforeMock = groupRequests.length

  await visitor.route(GROUPS_ROUTE, async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    const group = json.data.find((item) => item.id === zoneId)
    const [first, second] = group.participants

    group.games = [
      {
        id: 9001,
        round: null,
        match: null,
        entry1_id: first.entry_id,
        entry2_id: null,
        status: { code: 'in_progress', label: 'En juego' },
        winner_entry_id: null,
        best_of: null,
        sets_to_win: null,
        sets: [],
      },
      {
        id: 9002,
        round: 1,
        match: 1,
        entry1_id: first.entry_id,
        entry2_id: second.entry_id,
        status: { code: 'finished', label: 'Finalizado' },
        winner_entry_id: 999999,
        best_of: 5,
        sets_to_win: 3,
        sets: [
          { number: 1, entry1_score: 11, entry2_score: 11 },
          { number: 2, entry1_score: 21, entry2_score: 19 },
        ],
      },
      {
        id: 9003,
        round: 2,
        match: 1,
        entry1_id: first.entry_id,
        entry2_id: second.entry_id,
        status: { code: 'pending', label: 'Pendiente' },
        winner_entry_id: null,
        best_of: 7,
        sets_to_win: 4,
        sets: [],
      },
    ]

    await route.fulfill({
      status: response.status(),
      contentType: 'application/json',
      body: JSON.stringify(json),
    })
  })

  await visitor.reload()
  await expect(visitor.getByRole('heading', { level: 4, name: 'Sin ronda asignada' })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 4, name: 'Ronda 0' })).toHaveCount(0)
  await expect(visitor.getByRole('heading', { level: 4 })).toHaveText([
    'Sin ronda asignada',
    'Ronda 1',
    'Ronda 2',
  ])
  await expect(visitor.getByText('—', { exact: true })).toBeVisible()
  await expect(visitor.getByText('11-11', { exact: true })).toBeVisible()
  await expect(visitor.getByText('21-19', { exact: true })).toBeVisible()
  await expect(visitor.getByText('Ganó', { exact: true })).toHaveCount(0)
  await expect(visitor.getByText('Sin sets registrados')).toHaveCount(0)
  await expect(visitor.getByText('0-0')).toHaveCount(0)
  await expect(visitor.getByText('Mejor de 5 sets', { exact: true })).toBeVisible()
  await expect(visitor.getByText(RULES_7)).toBeVisible()
  await expect(visitor.getByText(RULES_3)).toHaveCount(0)

  const mockedLive = visitor.locator('li', { hasText: 'En juego' })
  await expect(mockedLive.getByText('Sets:')).toHaveCount(0)
  await expect(mockedLive.getByText('—', { exact: true })).toBeVisible()
  expect(groupRequests.length).toBeGreaterThan(beforeMock)
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-mock-contract')

  await publishReview(REVIEW_DIR)
  await anonymous.close()
})
