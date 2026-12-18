import { execFile } from 'node:child_process'
import { copyFile, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { expect, test } from '../support/fixture.js'
import { apiRequest } from '../support/apiSession.js'
import { loginAsRole } from '../support/roleAuth.js'
import { DEFAULT_LOCATION, escapeRegExp, executionDate } from '../support/ui.js'

test.use({ video: 'off' })

const exec = promisify(execFile)
const REVIEW_DIR = '/home/charss/tdm-review/pub-005e-ui'
const TREE_DIR = '/home/charss/tdm-review/pub-005f3-ui'
const BEFORE_DIR = '/home/charss/tdm-review/pub-005f-ui'
const TOURNAMENT = 'Copa pública de eliminatorias'
const GROUPS = 'Singles con grupos y llave'
const DIRECT = 'Singles de eliminación directa'
const BYE = 'Singles con pase directo'
const DONE = 'Singles finalizada'
const DOUBLES = 'Dobles con nombres largos'
const DOUBLES_ORIGIN = 'Dobles con procedencia'
const WIDE = 'Singles de treinta y dos'
const TWO = 'Singles de dos'
const EIGHT = 'Singles de ocho'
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
    const scrollers = [...document.querySelectorAll('[data-round-scroller], [data-bracket-scroller]')]
    const offenders = []

    for (const el of document.body.querySelectorAll('*')) {
      if (scrollers.some((scroller) => el !== scroller && scroller.contains(el))) {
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

async function matchColumns(page) {
  return page.locator('[data-match-list]').first().evaluate((list) => {
    const items = [...list.children]

    if (items.length < 2) {
      return 1
    }

    const [first, second] = items.map((item) => item.getBoundingClientRect().top)

    return Math.abs(first - second) < 4 ? 2 : 1
  })
}

function expectedPairs(rounds) {
  const pairs = []

  for (let index = 0; index < rounds.length - 1; index += 1) {
    const current = rounds[index]
    const next = rounds[index + 1]

    for (let matchIndex = 0; matchIndex < current.matches.length; matchIndex += 2) {
      const left = current.matches[matchIndex]
      const right = current.matches[matchIndex + 1]
      const destination = next.matches[matchIndex / 2]

      pairs.push({
        left: left.slot,
        right: right.slot,
        destination: destination.slot,
        sources: destination.source_slots,
      })
    }
  }

  return pairs
}

async function readTree(page) {
  return page.evaluate(() => {
    const scroller = document.querySelector('[data-bracket-scroller]')
    const columns = [...scroller.querySelectorAll('[data-bracket-round]')]
    const cards = [...document.querySelectorAll('[data-slot]')].map((card) => ({
      slot: card.dataset.slot,
      text: card.textContent ?? '',
      dashed: getComputedStyle(card).borderTopStyle === 'dashed',
      titles: [...card.querySelectorAll('[title]')].map((node) => node.getAttribute('title') ?? ''),
      names: [...card.querySelectorAll('[title]')].map((node) => ({
        title: node.getAttribute('title') ?? '',
        clipped: node.scrollHeight > node.clientHeight + 1,
      })),
    }))
    const rect = (node) => node.getBoundingClientRect()
    const treeCards = [...scroller.querySelectorAll('[data-slot]')]
    const clipped = treeCards
      .filter((card) => card.scrollHeight > card.clientHeight + 1)
      .map((card) => card.dataset.slot)
    const overlaps = []

    for (let left = 0; left < treeCards.length; left += 1) {
      for (let right = left + 1; right < treeCards.length; right += 1) {
        const a = rect(treeCards[left])
        const b = rect(treeCards[right])
        const width = Math.min(a.right, b.right) - Math.max(a.left, b.left)
        const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)

        if (width > 1 && height > 1) {
          overlaps.push(`${treeCards[left].dataset.slot}+${treeCards[right].dataset.slot}`)
        }
      }
    }

    const pairs = []

    columns.forEach((column) => {
      const round = Number(column.dataset.bracketRound)
      const items = [...column.querySelectorAll(':scope > ol > li')]

      items.forEach((item, index) => {
        if (!item.querySelector('[data-connector="pair"]')) {
          return
        }

        const partner = items[index + 1]
        const destination = document.querySelector(
          `[data-bracket-round="${round + 1}"] [data-slot="main:${round + 1}:${index / 2 + 1}"]`,
        )
        const first = item.querySelector('[data-slot]').getBoundingClientRect()
        const second = partner?.querySelector('[data-slot]')?.getBoundingClientRect()
        const target = destination?.getBoundingClientRect()
        const middle = second ? (first.top + first.height / 2 + second.top + second.height / 2) / 2 : null

        pairs.push({
          left: item.querySelector('[data-slot]').dataset.slot,
          right: partner?.querySelector('[data-slot]')?.dataset.slot ?? '',
          destination: destination?.dataset.slot ?? '',
          delta: target && middle != null ? Math.abs(middle - (target.top + target.height / 2)) : null,
          hasH: Boolean(item.querySelector('[data-connector="h"]')),
          partnerH: Boolean(partner?.querySelector('[data-connector="h"]')),
        })
      })
    })

    const selected = scroller.querySelector('[data-selected="true"] h3')
    const selectedBox = selected?.getBoundingClientRect()
    const scrollBox = scroller.getBoundingClientRect()
    const connector = scroller.querySelector('[data-connector="h"]')
    let connectorDistinct = true

    if (connector) {
      const border = getComputedStyle(connector).borderTopColor
      let node = connector.parentElement
      let background = ''

      while (node) {
        const color = getComputedStyle(node).backgroundColor

        if (color && color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') {
          background = color
          break
        }

        node = node.parentElement
      }

      connectorDistinct = border !== background && border !== 'rgba(0, 0, 0, 0)'
    }

    return {
      docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      innerOverflow: scroller.scrollWidth > scroller.clientWidth + 1,
      overflowFlag: scroller.dataset.bracketOverflow ?? '',
      hints: scroller.parentElement.querySelectorAll(':scope > .pointer-events-none').length,
      overlaps,
      clipped,
      slot: getComputedStyle(scroller.firstElementChild).getPropertyValue('--bracket-slot').trim(),
      height: Math.round(scroller.scrollHeight),
      pairs,
      cards,
      selectedVisible: Boolean(
        selectedBox
        && selectedBox.width > 0
        && selectedBox.left >= scrollBox.left - 4
        && selectedBox.right <= scrollBox.right + 4,
      ),
      debug: {
        selected: selected?.textContent?.trim() ?? null,
        rounds: columns.map((column) => column.getAttribute('data-selected')),
        header: selectedBox ? Math.round(selectedBox.right) : null,
        scroll: Math.round(scrollBox.right),
      },
      connectorDistinct,
    }
  })
}

function assertTree(report, payload, label) {
  const expected = expectedPairs(payload.rounds ?? [])

  expect(report.docOverflow, label).toBe(false)
  expect(report.overlaps, label).toEqual([])
  expect(report.clipped, label).toEqual([])
  expect(report.pairs, label).toHaveLength(expected.length)
  expect(report.selectedVisible, label).toBe(true)

  expected.forEach((pair, index) => {
    const seen = report.pairs[index]

    expect(seen.left, label).toBe(pair.left)
    expect(seen.right, label).toBe(pair.right)
    expect(seen.destination, label).toBe(pair.destination)
    expect(pair.sources, label).toEqual([pair.left, pair.right])
    expect(seen.delta, `${label} ${pair.left}`).toBeLessThan(4)
    expect(seen.hasH, label).toBe(true)
    expect(seen.partnerH, label).toBe(true)
  })

  if (report.innerOverflow) {
    expect(report.overflowFlag, label).not.toBe('none')
    expect(report.hints, label).toBeGreaterThan(0)
  } else {
    expect(report.overflowFlag, label).toBe('none')
  }

  if (expected.length > 0) {
    expect(report.connectorDistinct, label).toBe(true)
  }

  for (const round of payload.rounds ?? []) {
    for (const match of round.matches ?? []) {
      const card = report.cards.find((item) => item.slot === match.slot)

      expect(card, `${label} ${match.slot}`).toBeTruthy()

      if (match.is_bye) {
        expect(card.text, match.slot).toContain('Pase directo')
        expect(card.text, match.slot).not.toContain('(ganador)')
        expect(card.text, match.slot).not.toContain('Finalizado')
      }

      if (match.persistence === 'projected' && !match.is_bye) {
        expect(card.dashed, match.slot).toBe(true)
        expect(card.text, match.slot).toContain('Por definir')
      }

      for (const side of Object.values(match.sides ?? {})) {
        if (side?.kind === 'unknown' && side.source_slot) {
          const number = side.source_slot.split(':')[2]

          expect(card.text, match.slot).toContain(`· P${number}`)
          expect(card.text, match.slot).toContain(`, partido ${number}`)
        }
      }

      if (Array.isArray(match.sets) && match.sets.length > 0 && !match.is_bye) {
        expect(card.text, match.slot).toMatch(/\d/)

        if (match.winner_entry_id) {
          expect(card.text, match.slot).toContain('(ganador)')
        }
      }
    }
  }

  for (const participant of payload.participants ?? []) {
    if (!participant.origin) {
      continue
    }

    const origin = `${participant.origin.position}.º · ${participant.origin.group_name}`

    expect(report.cards.some((card) => card.text.includes(origin)), `${label} ${origin}`).toBe(true)

    if (participant.display_name) {
      const named = report.cards.flatMap((card) => card.names).find((name) => name.title === participant.display_name)

      expect(named, participant.display_name).toBeTruthy()
    }
  }
}

async function selectedRoundVisible(page) {
  return page.locator('[data-round-scroller] [aria-selected="true"]').evaluate((element) => {
    const scroller = element.closest('[data-round-scroller]')
    const item = element.getBoundingClientRect()
    const box = scroller.getBoundingClientRect()

    return item.left >= box.left - 1 && item.right <= box.right + 1 && item.width > 0
  })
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
    ['390x844-light-origin.png', '01-mobile-origin.png'],
    ['360x800-light-bye.png', '02-mobile-bye.png'],
    ['390x844-light-known.png', '03-mobile-known.png'],
    ['390x844-light-seven.png', '04-mobile-seven.png'],
    ['360x800-light-selector.png', '05-mobile-selector.png'],
    ['1366x768-light-grid.png', '06-desktop-grid.png'],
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
    fit("390x844-light-origin.png", 390),
    fit("360x800-light-bye.png", 360),
    fit("390x844-light-seven.png", 390),
    fit("390x844-light-groups.png", 390),
], f"{summary}/mobile-review.png")
row([
    fit("1366x768-light-grid.png", 680),
    fit("1366x768-dark-grid.png", 680),
    fit("1920x1080-light-rules.png", 720),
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
  const doneId = await createCompetition(DONE, 'singles', {
    third_place_mode: 'playoff',
    semifinal_best_of: 5,
    final_best_of: 7,
  })
  const wideId = await createCompetition(WIDE, 'singles', {
    knockout_stage_best_of: 5,
    third_place_mode: 'none',
  })
  const doublesOriginId = await createCompetition(DOUBLES_ORIGIN, 'doubles', {
    format: 'groups_knockout',
    third_place_mode: 'none',
  })
  const doublesId = await createCompetition(DOUBLES, 'doubles', { third_place_mode: 'shared' })
  const emptyId = await createCompetition(EMPTY, 'singles', { third_place_mode: 'playoff' })
  const twoId = await createCompetition(TWO, 'singles')
  const eightId = await createCompetition(EIGHT, 'singles', { third_place_mode: 'playoff' })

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
  await finish(quarter, [
    [11, 9],
    [9, 11],
    [11, 8],
    [8, 11],
    [11, 7],
    [7, 11],
    [11, 4],
  ])

  const liveQuarter = (directBracket.body.data.games ?? []).find((game) => (
    game.bracket_round === 1 && game.is_bye === false && game.id !== quarter.id
  ))

  expect(liveQuarter?.id).toBeTruthy()
  await apiRequest(page, {
    method: 'POST',
    path: `/games/${liveQuarter.id}/sets`,
    expectedStatus: 200,
    data: {
      set_number: 1,
      player1_score: 11,
      player2_score: 3,
    },
  })

  for (let index = 1; index <= 32; index += 1) {
    const playerId = await createPlayer(`W${String(index).padStart(2, '0')}`, 'Amplio')
    await register(wideId, playerId)
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${wideId}/bracket`,
    expectedStatus: 201,
    data: {},
  })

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

  const doneSemis = (doneCreated.body.data.games ?? []).filter((item) => item.bracket_round === 1 && item.is_bye === false)

  expect(doneSemis.length).toBeGreaterThan(0)
  expect(doneSemis.every((game) => game.best_of === 5)).toBe(true)

  for (const game of doneSemis) {
    await finish(game, [[11, 0], [11, 0], [11, 0]])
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
  expect(finalGame.best_of).toBe(7)
  expect(thirdGame.best_of).toBe(5)
  await finish(finalGame, [[11, 9], [11, 7], [11, 6], [11, 8]])
  await finish(thirdGame, [[11, 6], [9, 11], [11, 4], [11, 5]])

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

  const originPlayers = [
    [valentina, martina],
    [sofia, lucia],
    [await createPlayer('Camila', 'Herrera de la Quintana'), await createPlayer('Renata', 'Sosa Belmonte')],
    [await createPlayer('Julia', 'Paredes Montenegro'), await createPlayer('Noa', 'Ibarra Castellanos')],
  ]
  const originEntries = []

  for (const pair of originPlayers) {
    const response = await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${doublesOriginId}/registrations`,
      expectedStatus: 201,
      data: { player_ids: pair },
    })
    originEntries.push(response.body.data.id)
  }

  const originGroup = async (name) => {
    const response = await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${doublesOriginId}/groups`,
      expectedStatus: 201,
      data: { name },
    })

    return response.body.data.id
  }
  const originA = await originGroup('Grupo A')
  const originB = await originGroup('Grupo B')

  for (const [groupId, entryIds] of [[originA, originEntries.slice(0, 2)], [originB, originEntries.slice(2)]]) {
    for (const entryId of entryIds) {
      await apiRequest(page, {
        method: 'POST',
        path: `/groups/${groupId}/players`,
        expectedStatus: 201,
        data: { competition_entry_id: entryId },
      })
    }

    await apiRequest(page, {
      method: 'POST',
      path: `/groups/${groupId}/round-robin-games`,
      expectedStatus: 201,
    })
  }

  const originGames = await apiRequest(page, {
    path: `/competitions/${doublesOriginId}/games`,
    expectedStatus: 200,
  })

  for (const game of originGames.body.data) {
    await finish(game, [[11, 0]])
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${doublesOriginId}/bracket`,
    expectedStatus: 201,
    data: {},
  })

  await register(emptyId, ana)
  await register(emptyId, beto)

  for (const [competitionId, count, prefix] of [[twoId, 2, 'Dos'], [eightId, 8, 'Ocho']]) {
    for (let index = 1; index <= count; index += 1) {
      await register(competitionId, await createPlayer(`${prefix}${index}`, 'Llave'))
    }

    await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${competitionId}/bracket`,
      expectedStatus: 201,
      data: {},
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
  await expect(visitor.getByText('Por definir').first()).toBeVisible()
  const groupsFinal = visitor.locator('li').filter({ hasText: 'Ganador de semifinal' })
  await expect(groupsFinal).toContainText('Partido 1')
  await expect(groupsFinal).toContainText('Partido 2')
  await expect(groupsFinal).not.toContainText('Ganador de semifinal ·')
  await expect(visitor.getByRole('heading', { name: 'Tercer puesto' })).toHaveCount(0)
  await expect(visitor.getByText('Sets:')).toHaveCount(0)
  expect(calls(bracketRequests, groupsId)).toBe(1)

  await visitor.getByRole('tab', { name: 'Resumen' }).click()
  await expect(visitor).toHaveURL(new RegExp(`/competitions/${groupsId}\\?modality=singles$`))
  await expect(visitor.getByRole('heading', { name: 'Reglas de juego' })).toBeVisible()
  expect(calls(bracketRequests, groupsId)).toBe(1)

  await visitor.getByRole('tab', { name: 'Eliminatorias' }).click()
  await expect(visitor).toHaveURL(/section=knockout&round=2(?:&|$)/)
  await expect(groupsFinal).toContainText('Partido 1')
  expect(calls(bracketRequests, groupsId)).toBe(1)

  await visitor.goBack()
  await expect(visitor.getByRole('heading', { name: 'Reglas de juego' })).toBeVisible()
  await visitor.goForward()
  await expect(visitor).toHaveURL(/section=knockout&round=2(?:&|$)/)
  await expect(groupsFinal).toContainText('Partido 1')
  expect(calls(bracketRequests, groupsId)).toBe(1)

  await visitor.reload()
  await expect(visitor).toHaveURL(/section=knockout&round=2(?:&|$)/)
  await expect(groupsFinal).toContainText('Partido 1')
  expect(calls(bracketRequests, groupsId)).toBe(2)

  await visitor.goto(`${groupsPath}&section=knockout`)
  await expect(visitor).toHaveURL(/section=knockout&round=1(?:&|$)/)
  await expect(visitor.getByText('1.º · Grupo A')).toBeVisible()
  expect(calls(bracketRequests, groupsId)).toBe(3)

  await visitor.goto(`${groupsPath}&section=knockout&round=9`)
  await expect(visitor).toHaveURL(/round=1(?:&|$)/)
  await visitor.goto(`${groupsPath}&section=knockout&round=02`)
  await expect(visitor).toHaveURL(/round=1(?:&|$)/)
  await expect(visitor).not.toHaveURL(/round=02/)
  expect(calls(bracketRequests, groupsId)).toBe(5)

  await visitor.getByRole('tab', { name: 'Grupos' }).click()
  await expect(visitor).toHaveURL(/section=groups&group=/)
  await expect(visitor).not.toHaveURL(/round=/)
  await expect(visitor.getByRole('table', { name: 'Posiciones' }).getByText('Ana García')).toBeVisible()
  expect(calls(groupRequests, groupsId)).toBe(1)
  expect(calls(bracketRequests, groupsId)).toBe(5)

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
  expect(scoreAt('11-8')).toBeGreaterThan(scoreAt('9-11'))
  expect(scoreAt('7-11')).toBeGreaterThan(scoreAt('11-8'))
  expect(scoreAt('11-4')).toBeGreaterThan(scoreAt('7-11'))
  await expect(finished).toContainText('Ganó')
  await expect(finished.getByText('Sets', { exact: true })).toBeVisible()
  await expect(finished).not.toContainText('Mejor de 7 sets')
  await expect(visitor.getByText('8 partidos · 1 finalizado · Mejor de 7 sets')).toBeVisible()
  await expect(visitor.getByText('En juego', { exact: true })).toBeVisible()
  await expect(visitor.getByText('11-3', { exact: true })).toBeVisible()
  await expect(visitor.getByText('Pendiente', { exact: true }).first()).toBeVisible()
  await expect(visitor.getByText('Proyectado')).toHaveCount(0)
  await expect(visitor.getByText('Por definir')).toHaveCount(0)
  expect(calls(bracketRequests, directId)).toBe(1)

  await visitor.getByRole('tab', { name: 'Eliminatorias' }).focus()
  await visitor.keyboard.press('Tab')
  await expect(visitor.getByRole('tab', { name: 'Por rondas', exact: true })).toBeFocused()
  await visitor.keyboard.press('Tab')
  await visitor.keyboard.press('Tab')
  const roundTab = visitor.getByRole('tab', { name: '8vos de final', exact: true })
  await expect(roundTab).toBeFocused()
  expect(await roundTab.evaluate((element) => getComputedStyle(element).boxShadow)).not.toBe('none')
  expect((await roundTab.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
  await visitor.getByRole('tab', { name: 'Semifinal', exact: true }).click()
  await expect(visitor).toHaveURL(/round=3(?:&|$)/)
  await expect(visitor.getByText('Por definir').first()).toBeVisible()
  expect(calls(bracketRequests, directId)).toBe(1)

  await visitor.goto(`${directPath}?section=knockout&round=4`)
  await expect(visitor).toHaveURL(/round=4(?:&|$)/)
  await expect(visitor.getByRole('heading', { level: 3, name: 'Final', exact: true })).toBeVisible()
  const directFinal = visitor.locator('li').filter({ hasText: 'Ganador de semifinal' })
  await expect(directFinal).toContainText('Partido 1')
  await expect(directFinal).toContainText('Partido 2')
  await expect(visitor.getByRole('heading', { name: 'Tercer puesto' })).toBeVisible()
  const thirdCard = visitor.locator('li').filter({ hasText: 'Perdedor de semifinal' })
  await expect(thirdCard).toContainText('Partido 1')
  await expect(thirdCard).toContainText('Partido 2')
  await expect(visitor.getByText('Por definir').first()).toBeVisible()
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
  await expect(byeCard).toContainText('Avanza a la siguiente ronda')
  await expect(byeCard).not.toContainText('Sets:')
  await expect(byeCard).not.toContainText('Mejor de')
  await expect(visitor.getByText(/1 partido · 1 pase directo/)).toBeVisible()
  await expect(visitor.getByText('1.º ·')).toHaveCount(0)
  await visitor.getByRole('tab', { name: 'Final', exact: true }).click()
  await expect(visitor.getByRole('heading', { name: 'Tercer puesto' })).toHaveCount(0)
  await expect(visitor.getByText('Por definir').first()).toBeVisible()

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
  await expect(visitor.getByText('1 partido · Mejor de 7 sets')).toBeVisible()
  await expect(visitor.getByRole('heading', { name: 'Tercer puesto' })).toBeVisible()
  await expect(visitor.getByText('1 partido · Mejor de 5 sets')).toBeVisible()
  await expect(visitor.getByText('11-5')).toBeVisible()
  await expect(visitor.getByText('Ganó').first()).toBeVisible()
  await expect(visitor.getByText('Proyectado')).toHaveCount(0)
  await expect(visitor.getByText('Por definir')).toHaveCount(0)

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
    expect(await matchColumns(visitor)).toBe(viewport.width >= 1024 ? 2 : 1)
    await shot(visitor, `${viewport.name}-light-quarters`)

    if (viewport.name === '390x844') {
      await shot(visitor, '390x844-light-seven')
    }

    if (viewport.name === '1366x768') {
      await shot(visitor, '1366x768-light-grid')
    }

    await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
    await assertNoHorizontalOverflow(visitor)
    expect(await contrast(visitor, 'h1')).toBeGreaterThan(4.5)
    expect(await contrast(visitor, '.tabular-nums')).toBeGreaterThan(4.5)

    if (viewport.name === '1366x768') {
      await shot(visitor, '1366x768-dark-grid')
    }

    await shot(visitor, `${viewport.name}-dark-quarters`)
    await visitor.getByRole('button', { name: 'Activar modo claro', exact: true }).click()
    expect(await contrast(visitor, 'h1')).toBeGreaterThan(4.5)
  }

  await visitor.setViewportSize({ width: 1023, height: 800 })
  expect(await matchColumns(visitor)).toBe(1)
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '1023x800-light-grid')
  await visitor.setViewportSize({ width: 1024, height: 800 })
  expect(await matchColumns(visitor)).toBe(2)
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '1024x800-light-grid')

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

  await visitor.setViewportSize({ width: 390, height: 844 })
  await ensureLight(visitor)
  await visitor.goto(`${directPath}?section=knockout&round=2`)
  const knownCard = visitor.locator('li').filter({ hasText: 'Directo' }).filter({ hasText: 'Ganador de 8vos de final' })
  await expect(knownCard).toHaveCount(1)
  await expect(knownCard).toContainText('Por definir')
  await expect(knownCard).not.toContainText('Proyectado')
  await expect(knownCard).not.toContainText('Pendiente')
  expect(await knownCard.evaluate((node) => getComputedStyle(node).borderTopStyle)).toBe('dashed')
  const unknownCard = visitor.locator('li').filter({ hasText: 'Ganador de 8vos de final' }).filter({ hasNotText: 'Directo' })
  await expect(unknownCard.first()).toContainText('Por definir')
  await expect(unknownCard.first()).toContainText('Partido')
  await expect(unknownCard.first()).not.toContainText('Pendiente')
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-known')

  await visitor.goto(`${directPath}?section=knockout&round=4`)
  await expect(visitor.getByRole('heading', { level: 3, name: 'Final', exact: true })).toBeVisible()
  expect(await selectedRoundVisible(visitor)).toBe(true)
  const unknownFinal = visitor.locator('li').filter({ hasText: 'Ganador de semifinal' })
  await expect(unknownFinal).toContainText('Partido 1')
  await expect(unknownFinal).toContainText('Partido 2')
  await expect(unknownFinal).not.toContainText('Directo')
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-unknown')

  await visitor.setViewportSize({ width: 360, height: 800 })
  await visitor.goto(`/p/${publicId}/competitions/${wideId}?section=knockout&round=5`)
  await expect(visitor.getByRole('heading', { level: 3, name: 'Final', exact: true })).toBeVisible()
  await expect(visitor.getByRole('tab', { name: '16avos de final', exact: true })).toHaveText('Dieciseisavos')
  await expect(visitor.locator('[data-round-scroller] [aria-selected="true"]')).toHaveText('Final')
  await expect.poll(() => selectedRoundVisible(visitor)).toBe(true)
  const wideScroller = visitor.locator('[data-round-scroller]')
  expect(await wideScroller.evaluate((node) => node.scrollWidth > node.clientWidth + 1)).toBe(true)
  await expect(wideScroller).not.toHaveAttribute('data-round-overflow', 'none')
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '360x800-light-selector')
  await visitor.getByRole('tab', { name: 'Final', exact: true }).focus()
  await visitor.keyboard.press('Shift+Tab')
  const previousRound = visitor.locator('[data-round-scroller] button:focus')
  await expect(previousRound).toBeFocused()
  expect((await previousRound.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(`/p/${publicId}/competitions/${doublesOriginId}?modality=doubles&section=knockout`)
  await expect(visitor.getByText(PAIR)).toBeVisible()
  await expect(visitor.getByText('1.º · Grupo A')).toBeVisible()
  await expect(visitor.getByText('Herrera de la Quintana')).toBeVisible()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-doubles-origin')
  await visitor.setViewportSize({ width: 1366, height: 768 })
  expect(await matchColumns(visitor)).toBe(2)
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '1366x768-light-doubles-origin')

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(`${groupsPath}&section=groups`)
  await expect(visitor.getByRole('heading', { name: 'Partidos' })).toBeVisible()
  await expect(visitor.getByText('11-0', { exact: true }).first()).toBeVisible()
  await expect(visitor.getByText('Sets', { exact: true }).first()).toBeVisible()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-groups')
  await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-dark-groups')

  await visitor.setViewportSize({ width: 1920, height: 1080 })
  await ensureLight(visitor)
  await visitor.goto(`/p/${publicId}/competitions/${doneId}?section=knockout&round=2`)
  await expect(visitor.getByText('1 partido · Mejor de 7 sets')).toBeVisible()
  await expect(visitor.getByText('1 partido · Mejor de 5 sets')).toBeVisible()
  expect(await matchColumns(visitor)).toBe(1)
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '1920x1080-light-rules')
  await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '1920x1080-dark-rules')

  await visitor.setViewportSize({ width: 360, height: 800 })
  await ensureLight(visitor)
  const wideBefore = calls(bracketRequests, wideId)
  await visitor.goto(`/p/${publicId}/competitions/${wideId}?section=knockout&round=5&view=bracket`)
  await expect(visitor).toHaveURL(/section=knockout/)
  await expect(visitor).toHaveURL(/round=5(?:&|$)/)
  await expect(visitor).toHaveURL(/view=bracket(?:&|$)/)
  await expect(visitor.getByRole('tab', { name: 'Llave', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(visitor.locator('[data-slot="main:5:1"]')).toBeVisible()
  await expect(visitor.locator('[data-slot="main:1:1"]')).toBeAttached()
  const bracketScroller = visitor.locator('[data-bracket-scroller]')
  expect(await bracketScroller.evaluate((node) => node.scrollWidth > node.clientWidth + 1)).toBe(true)
  await expect(bracketScroller).not.toHaveAttribute('data-bracket-overflow', 'none')
  await assertNoHorizontalOverflow(visitor)
  const aligned = await visitor.evaluate(() => {
    const box = (slot) => document.querySelector(`[data-slot="${slot}"]`)?.getBoundingClientRect()
    const first = box('main:1:1')
    const second = box('main:1:2')
    const destination = box('main:2:1')

    if (!first || !second || !destination) {
      return null
    }

    const middle = (first.top + first.height / 2 + second.top + second.height / 2) / 2

    return Math.abs(middle - (destination.top + destination.height / 2))
  })
  expect(aligned).not.toBeNull()
  expect(aligned).toBeLessThan(4)
  expect(calls(bracketRequests, wideId)).toBe(wideBefore + 1)

  await visitor.getByRole('tab', { name: 'Por rondas', exact: true }).click()
  await expect(visitor).toHaveURL(/section=knockout/)
  await expect(visitor).toHaveURL(/round=5(?:&|$)/)
  await expect(visitor).not.toHaveURL(/view=/)
  await expect(visitor.locator('[data-match-list]')).toBeVisible()
  expect(calls(bracketRequests, wideId)).toBe(wideBefore + 1)

  await visitor.getByRole('tab', { name: 'Llave', exact: true }).click()
  await expect(visitor).toHaveURL(/view=bracket(?:&|$)/)
  await expect(visitor.locator('[data-bracket-scroller]')).toBeVisible()
  expect(calls(bracketRequests, wideId)).toBe(wideBefore + 1)

  await visitor.reload()
  await expect(visitor).toHaveURL(/view=bracket(?:&|$)/)
  await expect(visitor).toHaveURL(/round=5(?:&|$)/)
  await expect(visitor.locator('[data-slot="main:5:1"]')).toBeVisible()
  expect(calls(bracketRequests, wideId)).toBe(wideBefore + 2)

  await visitor.evaluate(() => {
    window.__sameDocument = true
  })
  await visitor.locator('[data-slot="main:1:6"]').click()
  await expect(visitor).toHaveURL(/section=knockout/)
  await expect(visitor).toHaveURL(/round=1(?:&|$)/)
  await expect(visitor).not.toHaveURL(/view=/)
  const detail = visitor.locator('[data-match-list] [data-game-key="main:1:6"]')
  await expect(detail).toBeFocused()
  await expect(detail).toBeInViewport()
  await expect(detail).toContainText('Partido 6')
  expect(calls(bracketRequests, wideId)).toBe(wideBefore + 2)
  expect(await visitor.evaluate(() => window.__sameDocument === true)).toBe(true)
  await assertNoHorizontalOverflow(visitor)
  await visitor.goBack()
  await expect(visitor).toHaveURL(/round=1(?:&|$)/)
  await expect(visitor).toHaveURL(/view=bracket(?:&|$)/)
  await expect(visitor.locator('[data-slot="main:1:6"]')).toBeFocused()
  await expect(visitor.locator('[data-slot="main:1:6"]')).toBeInViewport()
  expect(calls(bracketRequests, wideId)).toBe(wideBefore + 2)
  expect(await visitor.evaluate(() => window.__sameDocument === true)).toBe(true)

  await visitor.goto(`/p/${publicId}/competitions/${wideId}?section=knockout&round=5&view=tree`)
  await expect(visitor).not.toHaveURL(/view=/)
  await expect(visitor.locator('[data-match-list]')).toBeVisible()

  await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
  await visitor.goto(`/p/${publicId}/competitions/${wideId}?section=knockout&view=bracket`)
  const connectorGap = await visitor.locator('[data-connector="h"]').first().evaluate((element) => {
    const border = getComputedStyle(element).borderTopColor
    let node = element.parentElement
    let background = ''

    while (node) {
      const color = getComputedStyle(node).backgroundColor

      if (color && color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') {
        background = color
        break
      }

      node = node.parentElement
    }

    return border !== background && border !== 'rgba(0, 0, 0, 0)'
  })
  expect(connectorGap).toBe(true)
  await assertNoHorizontalOverflow(visitor)

  await ensureLight(visitor)
  await visitor.goto(`/p/${publicId}/competitions/${byeId}?section=knockout&view=bracket`)
  await expect(visitor.locator('[data-bracket-scroller]').getByText('Pase directo')).toBeVisible()
  await expect(visitor.locator('[data-slot="third_place"]')).toHaveCount(0)
  await assertNoHorizontalOverflow(visitor)

  await visitor.goto(`/p/${publicId}/competitions/${doublesOriginId}?modality=doubles&section=knockout&view=bracket`)
  const longName = visitor.locator('[data-slot]').filter({ hasText: PAIR }).first()
  await expect(longName).toBeVisible()
  await expect(longName.getByTitle(PAIR)).toBeVisible()
  const nameFits = await longName.evaluate((card) => card.scrollWidth <= card.clientWidth + 1)
  expect(nameFits).toBe(true)
  await assertNoHorizontalOverflow(visitor)

  await visitor.goto(`/p/${publicId}/competitions/${doneId}?section=knockout&view=bracket`)
  await expect(visitor.getByRole('heading', { name: 'Tercer puesto' })).toBeVisible()
  await expect(visitor.locator('[data-bracket-round] [data-slot="third_place"]')).toHaveCount(0)
  await expect(visitor.locator('[data-slot="third_place"]')).toBeVisible()
  await expect(visitor.locator('[data-slot="third_place"]')).not.toContainText('Sets')
  const doneBefore = calls(bracketRequests, doneId)
  await visitor.locator('[data-slot="third_place"]').focus()
  await visitor.keyboard.press('Enter')
  await expect(visitor).toHaveURL(/round=2(?:&|$)/)
  await expect(visitor).not.toHaveURL(/view=/)
  await expect(visitor.locator('[data-game-key="third_place"]')).toBeFocused()
  await expect(visitor.locator('[data-game-key="third_place"]')).toBeInViewport()
  await expect(visitor.getByRole('heading', { name: 'Tercer puesto' })).toBeVisible()
  expect(calls(bracketRequests, doneId)).toBe(doneBefore)

  await visitor.goto(`/p/${publicId}/competitions/${doublesId}?modality=doubles&section=knockout&view=bracket`)
  await expect(visitor.getByRole('heading', { name: 'Tercer puesto' })).toHaveCount(0)

  await visitor.goto(`${groupsPath}&section=groups&view=bracket`)
  await expect(visitor).not.toHaveURL(/view=/)
  await expect(visitor.getByRole('heading', { name: 'Partidos' })).toBeVisible()

  await visitor.waitForTimeout(61_000)
  await mkdir(TREE_DIR, { recursive: true })
  const publicBracket = async (competitionId) => {
    const response = await apiRequest(page, {
      path: `/public/tournaments/${publicId}/competitions/${competitionId}/bracket`,
      expectedStatus: 200,
    })

    return response.body.data
  }
  const scenes = [
    { id: twoId, name: 'dos', round: '1' },
    { id: byeId, name: 'bye', round: '1' },
    { id: eightId, name: 'ocho', round: '1' },
    { id: directId, name: 'dieciseis', round: '1' },
    { id: wideId, name: 'treintaidos', round: '5' },
    { id: doublesOriginId, name: 'dobles', round: '1', modality: 'doubles' },
    { id: doneId, name: 'final', round: '2' },
  ]
  const payloads = new Map()

  for (const scene of scenes) {
    payloads.set(scene.id, await publicBracket(scene.id))
  }

  const treeViewports = [
    { name: '360x800', width: 360, height: 800 },
    { name: '390x844', width: 390, height: 844 },
    { name: '430x932', width: 430, height: 932 },
    { name: '768x1024', width: 768, height: 1024 },
    { name: '1366x768', width: 1366, height: 768 },
    { name: '1920x1080', width: 1920, height: 1080 },
  ]

  const shotTree = async (name, full) => {
    const target = full
      ? visitor.locator('[data-bracket-scroller] > div').first()
      : visitor.locator('[data-bracket-scroller]')

    if (full) {
      await target.evaluate((node) => {
        node.parentElement.style.overflow = 'visible'
      })
      await target.screenshot({ path: join(TREE_DIR, name) })
      await target.evaluate((node) => {
        node.parentElement.style.overflow = ''
      })
      return
    }

    const box = await target.boundingBox()

    await visitor.screenshot({
      path: join(TREE_DIR, name),
      clip: {
        x: Math.max(0, box.x),
        y: Math.max(0, box.y),
        width: Math.min(box.width, visitor.viewportSize().width - box.x),
        height: Math.min(box.height, 760, visitor.viewportSize().height - box.y),
      },
    })
  }

  const density = []

  await mkdir(join(TREE_DIR, '.work'), { recursive: true })

  for (const scene of scenes) {
    const modality = scene.modality ? `&modality=${scene.modality}` : ''

    await visitor.goto(`/p/${publicId}/competitions/${scene.id}?section=knockout&round=${scene.round}&view=bracket${modality}`)
    await expect(visitor.locator('[data-bracket-scroller]')).toBeVisible()

    for (const viewport of treeViewports) {
      await visitor.setViewportSize(viewport)

      for (const theme of ['light', 'dark']) {
        if (theme === 'light') {
          await ensureLight(visitor)
        } else {
          const dark = visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true })

          if (await dark.isVisible()) {
            await dark.click()
          }
        }

        const label = `${viewport.name} ${theme} ${scene.name}`

        await expect.poll(async () => {
          const report = await readTree(visitor)
          const overflowOk = report.innerOverflow
            ? report.overflowFlag !== 'none' && report.hints > 0
            : report.overflowFlag === 'none'

          if (report.selectedVisible && overflowOk) {
            return 'ok'
          }

          return JSON.stringify(report.debug)
        }, { timeout: 4000 }).toBe('ok')
        assertTree(await readTree(visitor), payloads.get(scene.id), label)
        await assertNoHorizontalOverflow(visitor)

        if (viewport.name === '1366x768' && theme === 'light') {
          const report = await readTree(visitor)

          density.push({
            scene: scene.name,
            firstRound: payloads.get(scene.id).rounds[0].matches.length,
            slot: report.slot,
            height: report.height,
          })
        }

        const shotName = `${viewport.name}-${theme}-${scene.name}`

        if (['390x844-light-ocho', '390x844-light-bye', '390x844-dark-dobles'].includes(shotName)) {
          await shotTree(`${shotName}.png`, true)
        }

        if (shotName === '1366x768-dark-treintaidos') {
          await shotTree(join('.work', `${shotName}.png`), true)
        }

        if (['390x844-light-ocho', '1366x768-light-dieciseis', '1920x1080-dark-treintaidos'].includes(shotName)) {
          await visitor.evaluate(() => window.scrollTo(0, 0))
          await visitor.screenshot({ path: join(TREE_DIR, `${shotName}-viewport.png`) })
        }
      }
    }

    if (scene.name === 'treintaidos') {
      await visitor.setViewportSize({ width: 360, height: 800 })
      const scroller = visitor.locator('[data-bracket-scroller]')

      await scroller.evaluate((node) => {
        node.scrollLeft = 0
      })
      await scroller.focus()
      await expect(scroller).toBeFocused()
      const before = await scroller.evaluate((node) => node.scrollLeft)

      await visitor.keyboard.press('ArrowRight')
      expect(await scroller.evaluate((node) => node.scrollLeft)).toBeGreaterThan(before)
    }
  }

  console.log(`densidad llave: ${JSON.stringify(density)}`)

  const treeSummary = join(TREE_DIR, 'review-summary')
  await mkdir(treeSummary, { recursive: true })
  await exec('python3', ['-c', `
from PIL import Image, ImageDraw, ImageFont
import sys

after, before, summary = sys.argv[1], sys.argv[2], sys.argv[3]
try:
    font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 20)
except OSError:
    font = ImageFont.load_default()

def labeled(path, label):
    image = Image.open(path).convert("RGB")
    canvas = Image.new("RGB", (image.width, image.height + 40), (226, 232, 240))
    ImageDraw.Draw(canvas).text((8, 8), label, fill=(15, 23, 42), font=font)
    canvas.paste(image, (0, 40))
    return canvas

def row(images, gap=24, background=(241, 245, 249)):
    canvas = Image.new("RGB", (sum(i.width for i in images) + gap * (len(images) - 1), max(i.height for i in images)), background)
    left = 0
    for image in images:
        canvas.paste(image, (left, 0))
        left += image.width + gap
    return canvas

def column(images, gap=24, background=(241, 245, 249)):
    canvas = Image.new("RGB", (max(i.width for i in images), sum(i.height for i in images) + gap * (len(images) - 1)), background)
    top = 0
    for image in images:
        canvas.paste(image, (0, top))
        top += image.height + gap
    return canvas

row([
    labeled(f"{before}/390x844-light-ocho.png", "Antes: llave de 8"),
    labeled(f"{after}/390x844-light-ocho.png", "Después: llave de 8"),
    labeled(f"{after}/390x844-light-ocho-viewport.png", "Después: 390x844 completo"),
]).save(f"{summary}/mobile-review.png")

column([
    labeled(f"{after}/1366x768-light-dieciseis-viewport.png", "Después: 1366x768 completo, llave de 16"),
    row([
        labeled(f"{before}/1366x768-dark-treintaidos.png", "Antes: llave de 32"),
        labeled(f"{after}/.work/1366x768-dark-treintaidos.png", "Después: llave de 32"),
    ]),
]).save(f"{summary}/desktop-review.png")
`, TREE_DIR, BEFORE_DIR, treeSummary])
  await rm(join(TREE_DIR, '.work'), { recursive: true, force: true })

  expect(observed.some((entry) => /\/realms\/|openid-connect|\/api\/v1\/me/.test(entry.url))).toBe(false)
  expect(observed.length).toBeGreaterThan(0)

  for (const entry of observed) {
    expect(entry.url).toContain('/api/v1/public/')
    expect(entry.authorization).toBe('')
  }

  await publishReview(REVIEW_DIR)
  await anonymous.close()
})
