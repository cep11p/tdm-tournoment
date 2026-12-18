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
const REVIEW_DIR = '/home/charss/tdm-review/pub-005g3-ui'
const TOURNAMENT = 'Copa pública de resultados'
const PLAYOFF = 'Singles con playoff'
const SHARED = 'Singles con tercer puesto compartido'
const NONE = 'Singles sin tercer puesto'
const TWO = 'Singles de dos'
const BYE = 'Singles de tres con pase'
const DOUBLES = 'Dobles con nombres largos'
const WIDE = 'Singles de dieciséis'
const GROUPS = 'Singles con eliminados de grupo'
const LIVE = 'Singles en curso'
const PENDING = 'Singles con tercer puesto pendiente'
const RESULTS_ROUTE = /\/api\/v1\/public\/tournaments\/[^/]+\/competitions\/\d+\/results(?:\?|$)/
const SERVER_MESSAGE = 'No se pudieron consultar los resultados de esta competencia.'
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

async function publishReview(dir) {
  const summary = join(dir, 'review-summary')

  await mkdir(summary, { recursive: true })
  const picks = [
    ['390x844-light-playoff.png', '01-podio-playoff.png'],
    ['390x844-light-shared.png', '02-podio-shared.png'],
    ['390x844-light-none.png', '03-podio-none.png'],
    ['390x844-dark-doubles.png', '04-dobles.png'],
    ['1366x768-light-bands.png', '05-bandas.png'],
    ['1366x768-light-groups.png', '06-grupos.png'],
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
    fit("390x844-light-playoff.png", 390),
    fit("390x844-light-shared.png", 390),
    fit("390x844-light-none.png", 390),
    fit("390x844-dark-doubles.png", 390),
], f"{summary}/mobile-review.png")
row([
    fit("1366x768-light-playoff.png", 680),
    fit("1366x768-light-bands.png", 680),
    fit("1366x768-dark-groups.png", 680),
], f"{summary}/desktop-review.png")
`, dir, summary])
}

test('P9: resultados públicos', async ({ page, browser }) => {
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

  const finish = async (game) => {
    const sets = Number(game.sets_to_win) || 1

    for (let index = 0; index < sets; index += 1) {
      await apiRequest(page, {
        method: 'POST',
        path: `/games/${game.id}/sets`,
        expectedStatus: 200,
        data: {
          set_number: index + 1,
          player1_score: 11,
          player2_score: 0,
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

  const createBracket = async (competitionId) => {
    const response = await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${competitionId}/bracket`,
      expectedStatus: 201,
      data: {},
    })

    return response.body.data.id
  }

  const openGames = (data) => (data.games ?? []).filter((game) => (
    game.is_bye === false
    && (game.status === 'pending' || game.status === 'in_progress')
    && game.side1
    && game.side2
  ))

  const completeBracket = async (competitionId) => {
    const bracketId = await createBracket(competitionId)

    for (let step = 0; step < 8; step += 1) {
      const data = await bracketOf(competitionId)
      const open = openGames(data)

      if (open.length > 0) {
        for (const game of open) {
          await finish(game)
        }

        continue
      }

      const mains = (data.games ?? []).filter((game) => game.bracket_purpose === 'main')
      const maxRound = Math.max(...mains.map((game) => game.bracket_round))
      const current = mains.filter((game) => game.bracket_round === maxRound)
      const currentDone = current.every((game) => game.status === 'finished' || game.is_bye)

      if (current.length === 1 && currentDone) {
        return
      }

      if (currentDone && current.length > 1) {
        await apiRequest(page, {
          method: 'POST',
          path: `/brackets/${bracketId}/next-round`,
          expectedStatus: 201,
        })

        continue
      }

      throw new Error(`La llave ${competitionId} quedó detenida.`)
    }

    throw new Error(`La llave ${competitionId} no terminó.`)
  }

  const playoffId = await createCompetition(PLAYOFF, 'singles', { third_place_mode: 'playoff' })
  const sharedId = await createCompetition(SHARED, 'singles', { third_place_mode: 'shared' })
  const noneId = await createCompetition(NONE, 'singles', { third_place_mode: 'none' })
  const twoId = await createCompetition(TWO, 'singles', { third_place_mode: 'playoff' })
  const byeId = await createCompetition(BYE, 'singles', { third_place_mode: 'shared' })
  const doublesId = await createCompetition(DOUBLES, 'doubles', { third_place_mode: 'shared' })
  const wideId = await createCompetition(WIDE, 'singles', { third_place_mode: 'none' })
  const groupsId = await createCompetition(GROUPS, 'singles', {
    format: 'groups_knockout',
    third_place_mode: 'shared',
  })
  const liveId = await createCompetition(LIVE, 'singles', { third_place_mode: 'playoff' })
  const pendingId = await createCompetition(PENDING, 'singles', { third_place_mode: 'playoff' })

  const ana = await createPlayer('Ana', 'García')
  const beto = await createPlayer('Beto', 'López')
  const carla = await createPlayer('Carla', 'Díaz')
  const diego = await createPlayer('Diego', 'Suárez')
  const core = [ana, beto, carla, diego]

  for (const competitionId of [playoffId, sharedId, noneId, liveId, pendingId]) {
    for (const playerId of core) {
      await register(competitionId, playerId)
    }
  }

  for (const playerId of [ana, beto]) {
    await register(twoId, playerId)
  }

  for (const playerId of [ana, beto, carla]) {
    await register(byeId, playerId)
  }

  for (const competitionId of [playoffId, sharedId, noneId, twoId, byeId]) {
    await completeBracket(competitionId)
  }

  await createBracket(liveId)
  const pendingBracketId = await createBracket(pendingId)
  const pendingSemis = openGames(await bracketOf(pendingId))

  expect(pendingSemis.length).toBeGreaterThan(0)

  for (const game of pendingSemis) {
    await finish(game)
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/brackets/${pendingBracketId}/next-round`,
    expectedStatus: 201,
  })
  const pendingFinal = openGames(await bracketOf(pendingId)).find((game) => game.bracket_purpose === 'main')

  expect(pendingFinal?.id).toBeTruthy()
  await finish(pendingFinal)

  const widePlayers = []

  for (let index = 1; index <= 16; index += 1) {
    const playerId = await createPlayer(`Ancho${String(index).padStart(2, '0')}`, 'Clasificación')
    widePlayers.push(playerId)
    await register(wideId, playerId)
  }

  await completeBracket(wideId)

  const doublesPlayers = [
    ['Valentina', 'Fernández del Valle'],
    ['Martina', 'Alonso de los Ríos'],
    ['Sofía', 'Benítez Ñandú'],
    ['Lucía', 'Castro'],
    ['Camila', 'Herrera de la Quintana'],
    ['Renata', 'Sosa Belmonte'],
    ['Julia', 'Paredes Montenegro'],
    ['Noa', 'Ibarra Castellanos'],
  ]
  const doublesIds = []

  for (const [first, last] of doublesPlayers) {
    doublesIds.push(await createPlayer(first, last))
  }

  for (let index = 0; index < doublesIds.length; index += 2) {
    await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${doublesId}/registrations`,
      expectedStatus: 201,
      data: { player_ids: [doublesIds[index], doublesIds[index + 1]] },
    })
  }

  await completeBracket(doublesId)

  const groupPlayers = [
    ['Elisa', 'Morales'],
    ['Franco', 'Navarro'],
    ['Greta', 'Ortiz'],
    ['Hugo', 'Paz'],
  ]
  const groupIds = []

  for (const [first, last] of groupPlayers) {
    groupIds.push(await createPlayer(first, last))
  }

  for (const playerId of groupIds) {
    await register(groupsId, playerId)
  }

  const group = await apiRequest(page, {
    method: 'POST',
    path: `/competitions/${groupsId}/groups`,
    expectedStatus: 201,
    data: { name: 'Grupo A' },
  })

  for (const playerId of groupIds) {
    await apiRequest(page, {
      method: 'POST',
      path: `/groups/${group.body.data.id}/players`,
      expectedStatus: 201,
      data: { player_id: playerId },
    })
  }

  await apiRequest(page, {
    method: 'POST',
    path: `/groups/${group.body.data.id}/round-robin-games`,
    expectedStatus: 201,
  })

  const groupGames = await apiRequest(page, {
    path: `/competitions/${groupsId}/games`,
    expectedStatus: 200,
  })
  const ranking = ['Elisa', 'Franco', 'Greta', 'Hugo']

  for (let left = 0; left < ranking.length; left += 1) {
    for (let right = left + 1; right < ranking.length; right += 1) {
      const game = groupGames.body.data.find((item) => {
        const names = [item.player1?.first_name, item.player2?.first_name]

        return names.includes(ranking[left]) && names.includes(ranking[right])
      })

      expect(game?.id).toBeTruthy()
      const winnerIsFirst = game.player1.first_name === ranking[left]

      await apiRequest(page, {
        method: 'POST',
        path: `/games/${game.id}/sets`,
        expectedStatus: 200,
        data: {
          set_number: 1,
          player1_score: winnerIsFirst ? 11 : 6,
          player2_score: winnerIsFirst ? 6 : 11,
        },
      })
    }
  }

  await completeBracket(groupsId)

  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${tournamentId}/publish`,
    expectedStatus: 200,
  })

  const publicResults = async (competitionId) => {
    const response = await apiRequest(page, {
      path: `/public/tournaments/${publicId}/competitions/${competitionId}/results`,
      expectedStatus: 200,
      auth: false,
    })

    return response.body.data
  }

  const publicDetail = async (competitionId) => {
    const response = await apiRequest(page, {
      path: `/public/tournaments/${publicId}/competitions/${competitionId}`,
      expectedStatus: 200,
      auth: false,
    })

    return response.body.data
  }

  const playoff = await publicResults(playoffId)
  const shared = await publicResults(sharedId)
  const none = await publicResults(noneId)
  const two = await publicResults(twoId)
  const bye = await publicResults(byeId)
  const doubles = await publicResults(doublesId)
  const wide = await publicResults(wideId)
  const grouped = await publicResults(groupsId)
  const live = await publicResults(liveId)
  const pending = await publicResults(pendingId)

  expect(playoff.available).toBe(true)
  expect(playoff.podium.third_place_entry_ids).toHaveLength(1)
  expect(playoff.podium.fourth_place_entry_id).toBeTruthy()
  expect(shared.podium.third_place_entry_ids).toHaveLength(2)
  expect(shared.podium.fourth_place_entry_id).toBeNull()
  expect(none.podium.third_place_entry_ids).toEqual([])
  expect(none.standings.some((row) => row.position === 3 && row.position_range_end === 4)).toBe(true)
  expect(two.standings).toHaveLength(2)
  expect(two.podium.third_place_entry_ids).toEqual([])
  expect(bye.podium.third_place_entry_ids).toEqual([])
  expect(bye.standings.some((row) => row.position === 3 && row.position_range_end === 4 && row.tied === true)).toBe(true)
  expect(doubles.podium.third_place_entry_ids).toHaveLength(2)
  expect(wide.standings.some((row) => row.position === 5 && row.position_range_end === 8)).toBe(true)
  expect(wide.standings.some((row) => row.position === 9 && row.position_range_end === 16)).toBe(true)
  expect(grouped.podium.third_place_entry_ids).toEqual([])
  expect(grouped.standings.some((row) => row.position === 3 && row.position_range_end === 3)).toBe(true)
  expect(live.available).toBe(false)
  expect(pending.available).toBe(false)
  expect((await publicDetail(liveId)).status.code).not.toBe('completed')
  expect((await publicDetail(pendingId)).status.code).not.toBe('completed')

  const nameOf = (payload, entryId) => payload.participants.find((item) => item.entry_id === entryId).display_name
  const champion = (payload) => nameOf(payload, payload.podium.champion_entry_id)
  const runner = (payload) => nameOf(payload, payload.podium.runner_up_entry_id)

  const anonymous = await browser.newContext({ baseURL: process.env.E2E_BASE_URL })
  await anonymous.addInitScript(() => localStorage.setItem('theme', 'light'))
  const visitor = await anonymous.newPage()
  const observed = []
  const resultRequests = []

  visitor.on('request', (request) => {
    const url = request.url()

    if (/8180|\/realms\/|openid-connect|\/api\/v1\//.test(url)) {
      observed.push({
        url,
        authorization: request.headers().authorization ?? '',
      })
    }

    if (RESULTS_ROUTE.test(url) && request.method() === 'GET') {
      resultRequests.push(url)
    }
  })

  const calls = (competitionId) => resultRequests.filter((url) => url.includes(`/competitions/${competitionId}/`)).length
  const pathOf = (competitionId, query = '') => `/p/${publicId}/competitions/${competitionId}${query}`

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(pathOf(liveId, '?modality=singles'))
  await expect(visitor.getByRole('heading', { level: 1, name: LIVE })).toBeVisible()
  await expect(visitor.getByRole('tab', { name: 'Resultados' })).toHaveCount(0)
  await expect(visitor.getByRole('tab', { name: 'Eliminatorias' })).toBeVisible()
  expect(calls(liveId)).toBe(0)

  await visitor.goto(pathOf(liveId, '?modality=singles&section=results&group=4&round=2&view=bracket'))
  await expect(visitor).toHaveURL(new RegExp(`/competitions/${liveId}\\?modality=singles$`))
  await expect(visitor.getByRole('tab', { name: 'Resumen' })).toHaveAttribute('aria-selected', 'true')
  expect(calls(liveId)).toBe(0)

  await visitor.goto(pathOf(pendingId, '?modality=singles&section=results'))
  await expect(visitor).toHaveURL(new RegExp(`/competitions/${pendingId}\\?modality=singles$`))
  await expect(visitor.getByRole('tab', { name: 'Resultados' })).toHaveCount(0)
  expect(calls(pendingId)).toBe(0)

  await visitor.goto(pathOf(playoffId, '?modality=singles'))
  await expect(visitor.getByRole('heading', { level: 1, name: PLAYOFF })).toBeVisible()
  await expect(visitor.getByRole('tab', { name: 'Resultados' })).toBeVisible()
  await expect(visitor.getByRole('tab', { name: 'Grupos' })).toHaveCount(0)
  expect(calls(playoffId)).toBe(0)

  await visitor.getByRole('tab', { name: 'Resultados' }).focus()
  await expect(visitor.getByRole('tab', { name: 'Resultados' })).toBeFocused()
  await visitor.keyboard.press('Enter')
  await expect(visitor).toHaveURL(new RegExp(`/competitions/${playoffId}\\?modality=singles&section=results$`))
  await expect(visitor.getByRole('heading', { name: 'Resultados finales' })).toBeVisible()
  await expect(visitor.getByText(champion(playoff)).first()).toBeVisible()
  await expect(visitor.getByText(runner(playoff)).first()).toBeVisible()
  await expect(visitor.getByText(nameOf(playoff, playoff.podium.third_place_entry_ids[0])).first()).toBeVisible()
  await expect(visitor.locator('[data-place="third"]')).toContainText('Tercer puesto')
  await expect(visitor.locator('[data-place="third"]')).not.toContainText('compartido')
  await expect(visitor.locator('[data-place]')).toHaveCount(3)
  await expect(visitor.locator('tr[data-tone="none"]')).toContainText('4.º')
  await expect(visitor.locator('tr[data-tone="none"]')).toContainText(nameOf(playoff, playoff.podium.fourth_place_entry_id))
  await expect(visitor.locator('[data-place="champion"]')).not.toContainText(nameOf(playoff, playoff.podium.fourth_place_entry_id))
  expect(calls(playoffId)).toBe(1)

  const order = await visitor.locator('[data-place]').evaluateAll((nodes) => nodes.map((node) => node.dataset.place))

  expect(order).toEqual(['champion', 'runner-up', 'third'])

  await visitor.getByRole('tab', { name: 'Resumen' }).click()
  await expect(visitor).toHaveURL(new RegExp(`/competitions/${playoffId}\\?modality=singles$`))
  await expect(visitor.getByRole('heading', { name: 'Reglas de juego' })).toBeVisible()
  expect(calls(playoffId)).toBe(1)

  await visitor.getByRole('tab', { name: 'Resultados' }).click()
  await expect(visitor.getByRole('heading', { name: 'Resultados finales' })).toBeVisible()
  expect(calls(playoffId)).toBe(1)

  await visitor.goBack()
  await expect(visitor.getByRole('heading', { name: 'Reglas de juego' })).toBeVisible()
  await visitor.goForward()
  await expect(visitor).toHaveURL(/section=results$/)
  expect(calls(playoffId)).toBe(1)

  await visitor.reload()
  await expect(visitor.getByRole('heading', { name: 'Resultados finales' })).toBeVisible()
  expect(calls(playoffId)).toBe(2)

  await visitor.goto(pathOf(sharedId, '?modality=singles&section=results&group=8&round=2&view=bracket'))
  await expect(visitor).toHaveURL(new RegExp(`/competitions/${sharedId}\\?modality=singles&section=results$`))
  await expect(visitor.locator('[data-place="third"]')).toContainText('Tercer puesto compartido')
  await expect(visitor.locator('[data-place="third"]')).toContainText(nameOf(shared, shared.podium.third_place_entry_ids[0]))
  await expect(visitor.locator('[data-place="third"]')).toContainText(nameOf(shared, shared.podium.third_place_entry_ids[1]))
  await expect(visitor.getByText('3.º–4.º').first()).toBeVisible()
  await expect(visitor.locator('[data-place="third"]')).not.toContainText('4.º')
  expect(calls(sharedId)).toBe(1)
  expect(calls(playoffId)).toBe(2)

  await visitor.goto(pathOf(noneId, '?section=results'))
  await expect(visitor.locator('[data-place]')).toHaveCount(2)
  await expect(visitor.locator('[data-place="third"]')).toHaveCount(0)
  await expect(visitor.getByRole('heading', { name: 'Reglas de juego' })).toHaveCount(0)
  const thirdCopy = await visitor.getByText('Tercer puesto', { exact: true }).allTextContents()
  expect(thirdCopy).toEqual([])
  await expect(visitor.getByText('3.º–4.º').first()).toBeVisible()
  await expect(visitor.locator('tr[data-band="3-4"][data-tone="none"]')).toHaveCount(2)

  await visitor.goto(pathOf(twoId, '?section=results'))
  await expect(visitor.locator('section[aria-labelledby="public-results-heading"] > header')).toHaveText('Resultados finales')
  await expect(visitor.locator('[data-place]')).toHaveCount(2)
  await expect(visitor.getByText('3.º')).toHaveCount(0)

  await visitor.goto(pathOf(byeId, '?section=results'))
  await expect(visitor.locator('[data-place]')).toHaveCount(2)
  await expect(visitor.locator('tr[data-band="3-4"]')).toHaveCount(1)
  await expect(visitor.locator('tr[data-band="3-4"]')).toHaveAttribute('data-tone', 'none')

  await visitor.goto(pathOf(doublesId, '?modality=doubles&section=results'))
  await expect(visitor).toHaveURL(/modality=doubles&section=results$/)
  await expect(visitor.locator('section[aria-labelledby="public-results-heading"] > header')).toHaveText('Resultados finales')
  await expect(visitor.getByText('Valentina Fernández del Valle / Martina Alonso de los Ríos').first()).toBeVisible()
  await expect(visitor.getByText('jugadores')).toHaveCount(0)

  await visitor.goto(pathOf(wideId, '?section=results'))
  await expect(visitor.locator('section[aria-labelledby="public-results-heading"] > header')).toHaveText('Resultados finales')
  const wideBands = await visitor.locator('tbody tr').evaluateAll((rows) => rows.map((row) => row.dataset.bandStart === 'true'))
  expect(wideBands.slice(0, 2)).toEqual([false, false])
  expect(wideBands[4]).toBe(true)
  expect(wideBands[8]).toBe(true)
  expect(wideBands.filter((value, index) => value && index !== 2 && index !== 4 && index !== 8)).toEqual([])
  await expect(visitor.getByText('5.º–8.º').first()).toBeVisible()
  await expect(visitor.getByText('9.º–16.º').first()).toBeVisible()
  await expect(visitor.locator('tbody tr')).toHaveCount(16)

  const wideOrder = await visitor.locator('tbody tr').evaluateAll((rows) => rows.map((row) => row.dataset.band))

  expect(wideOrder).toEqual(wide.standings.map((row) => `${row.position}-${row.position_range_end}`))

  await visitor.goto(pathOf(groupsId, '?modality=singles&section=results'))
  await expect(visitor.getByRole('tab', { name: 'Grupos' })).toBeVisible()
  await expect(visitor.getByRole('tab', { name: 'Resultados' })).toBeVisible()
  await expect(visitor.locator('[data-place]')).toHaveCount(2)
  await expect(visitor.locator('tr[data-band="3-3"]')).toHaveAttribute('data-tone', 'none')
  await expect(visitor.getByText('Greta Ortiz')).toBeVisible()
  await expect(visitor.getByText('Hugo Paz')).toBeVisible()
  expect(calls(groupsId)).toBe(1)

  const tabHeight = await visitor.getByRole('tab', { name: 'Resultados' }).evaluate((node) => node.getBoundingClientRect().height)

  expect(tabHeight).toBeGreaterThanOrEqual(44)

  const scenes = [
    [playoffId, 'playoff'],
    [sharedId, 'shared'],
    [noneId, 'none'],
    [twoId, 'two'],
    [doublesId, 'doubles'],
    [wideId, 'bands'],
    [groupsId, 'groups'],
  ]

  for (const [competitionId, name] of scenes) {
    await visitor.goto(pathOf(competitionId, '?section=results'))
    await expect(visitor.getByRole('heading', { name: 'Resultados finales' })).toBeVisible()

    for (const viewport of VIEWPORTS) {
      await visitor.setViewportSize({ width: viewport.width, height: viewport.height })
      await assertNoHorizontalOverflow(visitor)

      const clipped = await visitor.locator('[data-place] p, tbody td p').evaluateAll((nodes) => (
        nodes
          .filter((node) => getComputedStyle(node).textOverflow === 'ellipsis' || node.scrollHeight > node.clientHeight + 1)
          .map((node) => (node.textContent ?? '').trim())
      ))

      expect(clipped, `${viewport.name} ${name}`).toEqual([])
      await ensureLight(visitor)
      await shot(visitor, `${viewport.name}-light-${name}`)
      await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
      await assertNoHorizontalOverflow(visitor)
      await shot(visitor, `${viewport.name}-dark-${name}`)
      await ensureLight(visitor)
    }
  }

  await visitor.setViewportSize({ width: 360, height: 800 })
  await visitor.goto(pathOf(groupsId, '?section=results'))
  await expect(visitor.getByRole('tab', { name: 'Resumen' })).toBeVisible()
  await expect(visitor.getByRole('tab', { name: 'Grupos' })).toBeVisible()
  await expect(visitor.getByRole('tab', { name: 'Eliminatorias' })).toBeVisible()
  await expect(visitor.getByRole('tab', { name: 'Resultados' })).toBeVisible()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '360x800-light-four-tabs')

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(pathOf(liveId))
  await expect(visitor.getByRole('tab', { name: 'Resultados' })).toHaveCount(0)
  await shot(visitor, '390x844-light-pending')

  const beforeErrors = calls(playoffId)

  await visitor.route(RESULTS_ROUTE, (route) => route.fulfill({
    status: 500,
    contentType: 'application/json',
    body: JSON.stringify({ message: 'sin_filas' }),
  }))
  await visitor.goto(pathOf(playoffId, '?section=results'))
  await expect(visitor.getByRole('heading', { level: 1, name: PLAYOFF })).toBeVisible()
  await expect(visitor.getByText(SERVER_MESSAGE)).toBeVisible()
  await expect(visitor.getByText('sin_filas')).toHaveCount(0)
  await expect(visitor.getByRole('heading', { name: 'Resultados finales' })).toHaveCount(0)
  await expect(visitor.locator('[data-place]')).toHaveCount(0)
  await visitor.unroute(RESULTS_ROUTE)
  await visitor.getByRole('button', { name: 'Reintentar' }).click()
  await expect(visitor.getByRole('heading', { name: 'Resultados finales' })).toBeVisible()
  expect(calls(playoffId)).toBe(beforeErrors + 2)

  await visitor.route(RESULTS_ROUTE, (route) => route.fulfill({
    status: 429,
    contentType: 'application/json',
    body: JSON.stringify({ message: 'Too Many Attempts.' }),
  }))
  await visitor.goto(pathOf(playoffId, '?section=results'))
  await expect(visitor.getByRole('heading', { name: 'Demasiadas consultas' })).toBeVisible()
  await expect(visitor.getByText('Esperá un momento e intentá de nuevo.')).toBeVisible()
  await visitor.unroute(RESULTS_ROUTE)

  await visitor.route(RESULTS_ROUTE, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ data: { available: true } }),
  }))
  await visitor.goto(pathOf(playoffId, '?section=results'))
  await expect(visitor.getByText(SERVER_MESSAGE)).toBeVisible()
  await expect(visitor.locator('[data-place]')).toHaveCount(0)
  await visitor.unroute(RESULTS_ROUTE)

  await visitor.route(RESULTS_ROUTE, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      data: {
        available: false,
        third_place_mode: null,
        participants: [],
        podium: null,
        standings: [],
      },
    }),
  }))
  await visitor.goto(pathOf(playoffId, '?section=results'))
  await expect(visitor.getByRole('heading', { name: 'Resultados no disponibles' })).toBeVisible()
  await expect(visitor.locator('[data-place]')).toHaveCount(0)
  await expect(visitor.locator('tbody')).toHaveCount(0)
  await visitor.unroute(RESULTS_ROUTE)

  await visitor.route(RESULTS_ROUTE, (route) => route.abort('failed'))
  await visitor.goto(pathOf(playoffId, '?section=results'))
  await expect(visitor.getByRole('heading', { name: 'Sin conexión' })).toBeVisible()
  await visitor.unroute(RESULTS_ROUTE)

  await visitor.route(RESULTS_ROUTE, (route) => route.fulfill({
    status: 404,
    contentType: 'application/json',
    body: JSON.stringify({ message: COMPETITION_UNAVAILABLE }),
  }))
  await visitor.goto(pathOf(playoffId, '?section=results'))
  await expect(visitor.getByText(COMPETITION_UNAVAILABLE)).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 1, name: PLAYOFF })).toHaveCount(0)
  await expect(visitor.getByRole('link', { name: 'Volver al torneo' })).toBeVisible()
  await visitor.unroute(RESULTS_ROUTE)

  expect(observed.some((entry) => /\/realms\/|openid-connect|\/api\/v1\/me/.test(entry.url))).toBe(false)
  expect(observed.length).toBeGreaterThan(0)

  for (const entry of observed) {
    expect(entry.url).toContain('/api/v1/public/')
    expect(entry.authorization).toBe('')
  }

  await publishReview(REVIEW_DIR)
  await anonymous.close()
})
