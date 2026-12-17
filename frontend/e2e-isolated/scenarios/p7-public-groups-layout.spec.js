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
const REVIEW_DIR = process.env.PUB004G_REVIEW_DIR || '/home/charss/tdm-review/pub-004g-ui'
const GROUPS_ROUTE = /\/api\/v1\/public\/tournaments\/[^/]+\/competitions\/\d+\/groups(?:\?|$)/
const VIEWPORTS = [
  [360, 800],
  [390, 844],
  [430, 932],
  [768, 1024],
  [1023, 800],
  [1024, 768],
  [1025, 768],
  [1366, 768],
  [1920, 1080],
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

async function overflow(page) {
  return page.evaluate(() => {
    const width = window.innerWidth
    const offenders = []

    for (const el of document.body.querySelectorAll('*')) {
      const rect = el.getBoundingClientRect()

      if (rect.width === 0 && rect.height === 0) {
        continue
      }

      if (rect.right > width + 1 || rect.left < -1) {
        offenders.push(`${el.tagName}.${String(el.className).slice(0, 60)}`)

        if (offenders.length >= 5) {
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
}

async function contrast(page, locator) {
  return locator.evaluate((element) => {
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
    ['390x844-dark-singles.png', '02-mobile-dark-singles.png'],
    ['390x844-dark-doubles.png', '03-mobile-dark-doubles.png'],
    ['390x844-light-best-of-seven.png', '04-mobile-best-of-seven.png'],
    ['1366x768-light-singles.png', '05-desktop-light-singles.png'],
    ['1366x768-dark-doubles.png', '06-desktop-dark-doubles.png'],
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

def row(images, path, gap=12, background=(15, 23, 42)):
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
    fit("1366x768-dark-doubles.png", 680),
], f"{summary}/desktop-review.png")
`, dir, summary])
}

test('P7: distribución pública de grupos', async ({ page, browser }) => {
  await mkdir(REVIEW_DIR, { recursive: true })
  await loginAsRole(page, 'organizer')

  const start = executionDate()
  const created = await apiRequest(page, {
    method: 'POST',
    path: '/tournaments',
    expectedStatus: 201,
    data: {
      name: 'Copa pública consolidada',
      location: DEFAULT_LOCATION,
      start_date: start,
      end_date: addDays(start, 2),
    },
  })
  const tournamentId = created.body.data.id
  const publicId = created.body.data.public_id
  const categories = await apiRequest(page, { path: '/categories', expectedStatus: 200 })
  const category = categories.body.data[0]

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
        knockout_stage_best_of: bestOf,
        semifinal_best_of: bestOf,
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

  const enroll = async (competitionId, groupId, people) => {
    for (const [first, last] of people) {
      const playerId = await createPlayer(first, last)

      await apiRequest(page, {
        method: 'POST',
        path: `/competitions/${competitionId}/registrations`,
        expectedStatus: 201,
        data: { player_id: playerId },
      })
      await apiRequest(page, {
        method: 'POST',
        path: `/groups/${groupId}/players`,
        expectedStatus: 201,
        data: { player_id: playerId },
      })
    }
  }

  const gamesOf = async (competitionId, groupId) => {
    const listed = await apiRequest(page, {
      path: `/competitions/${competitionId}/games`,
      expectedStatus: 200,
    })

    return listed.body.data.filter((game) => game.group_id === groupId)
  }

  const record = async (game, winnerFirst, scores) => {
    for (const [index, [win, lose]] of scores.entries()) {
      const winnerIsFirst = game.player1.first_name === winnerFirst

      await apiRequest(page, {
        method: 'POST',
        path: `/games/${game.id}/sets`,
        expectedStatus: 200,
        data: {
          set_number: index + 1,
          player1_score: winnerIsFirst ? win : lose,
          player2_score: winnerIsFirst ? lose : win,
        },
      })
    }
  }

  const between = (games, left, right) => {
    const game = games.find((item) => {
      const names = [item.player1?.first_name, item.player2?.first_name]

      return names.includes(left) && names.includes(right)
    })

    expect(game?.id, `${left} vs ${right}`).toBeTruthy()

    return game
  }

  const singlesId = await createCompetition('Singles de cinco sets', 'singles', 5)
  const doublesId = await createCompetition('Dobles de tres sets', 'doubles', 3)
  const sevenId = await createCompetition('Singles de siete sets', 'singles', 7)
  const zoneId = await createGroup(singlesId, 'Zona principal')
  const emptyId = await createGroup(singlesId, 'Sin gente')

  await enroll(singlesId, zoneId, [
    ['Ana', 'Fernández del Valle'],
    ['Beto', 'López'],
    ['Ciro', 'Rival'],
    ['Diego', 'Suárez'],
  ])
  const zoneGames = await gamesOf(singlesId, zoneId)

  await record(between(zoneGames, 'Ana', 'Beto'), 'Ana', [[11, 8], [9, 11], [11, 7], [11, 5]])
  await record(between(zoneGames, 'Ciro', 'Diego'), 'Ciro', [[21, 19]])

  const pairPlayers = [
    await createPlayer('Valentina', 'Fernández del Valle'),
    await createPlayer('Martina', 'Alonso de los Ríos'),
    await createPlayer('Sofía', 'Benítez'),
    await createPlayer('Lucía', 'Castro'),
  ]
  const doublesGroupId = await createGroup(doublesId, 'Parejas del mediodía')

  for (const pair of [pairPlayers.slice(0, 2), pairPlayers.slice(2, 4)]) {
    const response = await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${doublesId}/registrations`,
      expectedStatus: 201,
      data: { player_ids: pair },
    })

    await apiRequest(page, {
      method: 'POST',
      path: `/groups/${doublesGroupId}/players`,
      expectedStatus: 201,
      data: { competition_entry_id: response.body.data.id },
    })
  }

  const doublesGames = await gamesOf(doublesId, doublesGroupId)

  expect(doublesGames).toHaveLength(1)
  await apiRequest(page, {
    method: 'POST',
    path: `/games/${doublesGames[0].id}/sets`,
    expectedStatus: 200,
    data: { set_number: 1, player1_score: 11, player2_score: 9 },
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/games/${doublesGames[0].id}/sets`,
    expectedStatus: 200,
    data: { set_number: 2, player1_score: 18, player2_score: 16 },
  })

  const sevenGroupId = await createGroup(sevenId, 'Zona de siete')
  await enroll(sevenId, sevenGroupId, [['Elena', 'Siete'], ['Fabián', 'Sets']])
  const sevenGames = await gamesOf(sevenId, sevenGroupId)

  expect(sevenGames).toHaveLength(1)
  const sevenSets = [
    ['Fabián', 11, 9],
    ['Elena', 11, 8],
    ['Fabián', 11, 7],
    ['Elena', 11, 6],
    ['Fabián', 11, 6],
    ['Elena', 18, 16],
    ['Elena', 21, 19],
  ]

  for (const [index, [winner, win, lose]] of sevenSets.entries()) {
    const winnerIsFirst = sevenGames[0].player1.first_name === winner

    await apiRequest(page, {
      method: 'POST',
      path: `/games/${sevenGames[0].id}/sets`,
      expectedStatus: 200,
      data: {
        set_number: index + 1,
        player1_score: winnerIsFirst ? win : lose,
        player2_score: winnerIsFirst ? lose : win,
      },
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
  let groupRequests = 0

  visitor.on('request', (request) => {
    if (GROUPS_ROUTE.test(request.url())) {
      groupRequests += 1
    }
  })

  const singlesPath = `/p/${publicId}/competitions/${singlesId}?section=groups&group=${zoneId}`
  const cards = async () => {
    const standings = await visitor.getByRole('region', { name: 'Posiciones' }).boundingBox()
    const games = await visitor.getByRole('region', { name: 'Partidos' }).boundingBox()

    return { standings, games }
  }

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(singlesPath)
  await expect(visitor.getByRole('heading', { level: 2, name: 'Fase de grupos' })).toBeVisible()
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toHaveValue(String(zoneId))
  await expect(visitor.getByText('4 jugadores · 6 partidos · 2 cupos de clasificación')).toBeVisible()
  await expect(visitor.getByText('Mejor de 5 sets', { exact: true })).toBeVisible()
  await expect(visitor.getByText('Gana con 3 sets')).toHaveCount(0)
  await expect(visitor.getByText('21-19', { exact: true })).toBeVisible()
  await expect(visitor.getByText('11-8', { exact: true })).toBeVisible()
  await expect(visitor.getByRole('list', { name: 'Participantes' })).toHaveCount(0)
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText('Ana Fernández del Valle')).toBeVisible()
  expect(await contrast(visitor, visitor.getByRole('heading', { level: 2 }))).toBeGreaterThanOrEqual(4.5)
  expect(await contrast(visitor, visitor.getByText('21-19', { exact: true }))).toBeGreaterThanOrEqual(4.5)
  expect(await contrast(visitor, visitor.getByRole('table', { name: 'Posiciones' }).getByText('Zona de clasificación').nth(0))).toBeGreaterThanOrEqual(4.5)
  const selectBox = await visitor.getByRole('combobox', { name: 'Grupo' }).boundingBox()

  expect(selectBox.height).toBeGreaterThanOrEqual(44)
  await visitor.getByRole('combobox', { name: 'Grupo' }).focus()
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toBeFocused()
  const requestsAfterLoad = groupRequests

  await visitor.getByRole('combobox', { name: 'Grupo' }).selectOption({ label: 'Sin gente' })
  await expect(visitor.getByText('Este grupo no tiene participantes.')).toBeVisible()
  await expect(visitor.getByRole('list', { name: 'Participantes' })).toHaveCount(0)
  expect(groupRequests).toBe(requestsAfterLoad)
  await visitor.getByRole('combobox', { name: 'Grupo' }).selectOption({ label: 'Zona principal' })

  for (const [width, height] of VIEWPORTS) {
    await visitor.setViewportSize({ width, height })
    const report = await overflow(visitor)

    expect(report.scrollWidth, report.offenders.join(' | ')).toBeLessThanOrEqual(report.clientWidth + 1)
    expect(report.offenders).toEqual([])
    const { standings, games } = await cards()

    if (width >= 1024) {
      expect(games.x).toBeGreaterThan(standings.x + 40)
      expect(games.height).toBeGreaterThan(standings.height + 20)
    } else {
      expect(games.y).toBeGreaterThan(standings.y + 20)
    }

    if (width === 390 || width === 1366 || width === 1023 || width === 1024) {
      await shot(visitor, `${width}x${height}-light-singles`)
      await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
      expect(await contrast(visitor, visitor.getByText('21-19', { exact: true }))).toBeGreaterThanOrEqual(4.5)
      await shot(visitor, `${width}x${height}-dark-singles`)
      await visitor.getByRole('button', { name: 'Activar modo claro', exact: true }).click()
    }
  }

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(`/p/${publicId}/competitions/${doublesId}?section=groups&group=${doublesGroupId}`)
  await expect(visitor.getByRole('heading', { level: 2, name: 'Parejas del mediodía' })).toBeVisible()
  await expect(visitor.getByRole('combobox', { name: 'Grupo' })).toHaveCount(0)
  await expect(visitor.getByText('2 parejas · 1 partido · 2 cupos de clasificación')).toBeVisible()
  await expect(visitor.getByText('Mejor de 3 sets', { exact: true })).toBeVisible()
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText('Valentina Fernández del Valle / Martina Alonso de los Ríos')).toBeVisible()
  await expect(visitor.getByText('18-16', { exact: true })).toBeVisible()
  const doublesReport = await overflow(visitor)

  expect(doublesReport.offenders).toEqual([])
  await shot(visitor, '390x844-light-doubles')
  await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
  await shot(visitor, '390x844-dark-doubles')
  await visitor.setViewportSize({ width: 1366, height: 768 })
  await shot(visitor, '1366x768-dark-doubles')
  await visitor.getByRole('button', { name: 'Activar modo claro', exact: true }).click()

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(`/p/${publicId}/competitions/${sevenId}?section=groups&group=${sevenGroupId}`)
  await expect(visitor.getByText('Mejor de 7 sets', { exact: true })).toBeVisible()
  await expect(visitor.getByText('21-19', { exact: true })).toBeVisible()
  await expect(visitor.getByText('18-16', { exact: true })).toBeVisible()
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText('Ganó')).toHaveCount(0)
  const sevenReport = await overflow(visitor)

  expect(sevenReport.offenders).toEqual([])
  await shot(visitor, '390x844-light-best-of-seven')
  await visitor.setViewportSize({ width: 1366, height: 768 })
  await shot(visitor, '1366x768-light-best-of-seven')

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(singlesPath)
  await visitor.route(GROUPS_ROUTE, async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    const group = json.data.find((item) => item.id === zoneId)

    group.standings.rows = group.standings.rows.slice(0, 2)
    await route.fulfill({
      status: response.status(),
      contentType: 'application/json',
      body: JSON.stringify(json),
    })
  })
  await visitor.reload()
  await expect(visitor.getByRole('list', { name: 'Participantes' }).getByText('Diego Suárez')).toBeVisible()
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText('Ana Fernández del Valle')).toBeVisible()
  await shot(visitor, '390x844-light-fallback-list')

  await publishReview(REVIEW_DIR)
  await anonymous.close()
})
