import { execFile } from 'node:child_process'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { expect, test } from '../support/fixture.js'
import { apiRequest } from '../support/apiSession.js'
import { loginAsRole } from '../support/roleAuth.js'
import { DEFAULT_LOCATION, executionDate } from '../support/ui.js'

test.use({ video: 'off' })

const REVIEW_DIR = '/home/charss/tdm-review/pub-005h-ui'
const MEASURE_LABEL = process.env.P10_MEASURE_LABEL || 'after'
const MEASURE_ONLY = process.env.P10_MEASURE_ONLY === '1'
const MEASURE = MEASURE_ONLY || Boolean(process.env.P10_MEASURE_LABEL)
const VISUAL = process.env.P10_VISUAL === '1'
// La API pública limita a 120 consultas por minuto: se espera la ventana en lugar de desactivarlo.
const RATE_WINDOW_MS = 61_000
const TOURNAMENT = 'Copa del portal público'
const CLOSED = 'Copa cerrada sin partidos'
const GROUPS = 'Singles con grupos en juego'
const AWAITING = 'Singles esperando eliminatorias'
const KNOCKOUT = 'Singles con llave en juego'
const DONE = 'Singles finalizada'
const DONE_GROUPS = 'Singles con grupos finalizada'
const UPCOMING = 'Singles sin inscripciones'
const NOT_PLAYED = 'Singles no disputada'
const FILLERS = Array.from({ length: 7 }, (_, index) => `Singles de relleno ${index + 1}`)
const MOBILE = [
  { name: '360x800', width: 360, height: 800 },
  { name: '390x844', width: 390, height: 844 },
  { name: '430x932', width: 430, height: 932 },
]

const exec = promisify(execFile)

async function publishReview(dir) {
  const summary = join(dir, 'review-summary')
  await mkdir(summary, { recursive: true })
  const picks = [
    ['390x844-light-summary.png', '01-mobile-resumen.png'],
    ['360x800-light-four-tabs.png', '02-mobile-cuatro-pestanas.png'],
    ['390x844-light-bracket.png', '03-mobile-llave.png'],
    ['390x844-light-results.png', '04-mobile-resultados.png'],
    ['390x844-dark-error.png', '05-mobile-error-oscuro.png'],
    ['1366x768-light-bracket.png', '06-desktop-llave.png'],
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

def row(images, path, gap=16, background=(241, 245, 249)):
    width = sum(image.width for image in images) + gap * (len(images) - 1)
    height = max(image.height for image in images)
    canvas = Image.new("RGB", (width, height), background)
    left = 0
    for image in images:
        canvas.paste(image, (left, 0))
        left += image.width + gap
    canvas.save(path)

def stack(images, path, gap=16, background=(241, 245, 249)):
    width = max(image.width for image in images)
    height = sum(image.height for image in images) + gap * (len(images) - 1)
    canvas = Image.new("RGB", (width, height), background)
    top = 0
    for image in images:
        canvas.paste(image, (0, top))
        top += image.height + gap
    canvas.save(path)

row([
    fit("390x844-light-summary.png", 390),
    fit("360x800-light-four-tabs.png", 390),
    fit("390x844-light-bracket.png", 390),
    fit("390x844-light-results.png", 390),
], f"{summary}/mobile-review.png")
stack([
    fit("1366x768-light-summary.png", 1366),
    fit("1366x768-dark-bracket.png", 1366),
], f"{summary}/desktop-review.png")
`, dir, summary])
}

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

async function measureSheet(page) {
  return page.evaluate(() => {
    const box = (node) => {
      if (!node) {
        return null
      }

      const rect = node.getBoundingClientRect()

      return { top: Math.round(rect.top + window.scrollY), height: Math.round(rect.height) }
    }
    const tabs = document.querySelector('[aria-label="Secciones de la competencia"]')
    const tabRows = tabs
      ? new Set([...tabs.querySelectorAll('[role="tab"]')].map((tab) => Math.round(tab.getBoundingClientRect().top))).size
      : 0
    const tabHeights = tabs ? [...tabs.querySelectorAll('[role="tab"]')].map((tab) => Math.round(tab.getBoundingClientRect().height)) : []

    return {
      layoutHeader: box(document.querySelector('header')),
      sheetHeader: box(document.querySelector('section header')),
      tabs: box(tabs),
      tabRows,
      minTab: tabHeights.length ? Math.min(...tabHeights) : null,
      sectionHeading: box(document.querySelector('#public-knockout-heading, #public-groups-heading, #public-results-heading')),
      presentation: box(document.querySelector('[aria-label="Presentación"]')),
      rounds: box(document.querySelector('[data-round-scroller]')),
      firstContent: box(document.querySelector('[data-game-key], [data-bracket-scroller], table')),
      docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    }
  })
}

test('P10: consolidación del portal público', async ({ page, browser }) => {
  test.setTimeout(15 * 60 * 1000)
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
  const closed = await apiRequest(page, {
    method: 'POST',
    path: '/tournaments',
    expectedStatus: 201,
    data: {
      name: CLOSED,
      location: DEFAULT_LOCATION,
      start_date: start,
      end_date: addDays(start, 1),
    },
  })
  const tournamentId = created.body.data.id
  const publicId = created.body.data.public_id
  const closedPublicId = closed.body.data.public_id
  const categories = await apiRequest(page, { path: '/categories', expectedStatus: 200 })
  const category = categories.body.data[0]

  expect(category?.id).toBeTruthy()

  const competitionData = (name, extra = {}) => ({
    name,
    category_id: category.id,
    type: 'singles',
    format: 'knockout_direct',
    points_per_set: 11,
    qualified_per_group: 1,
    group_stage_best_of: 1,
    knockout_stage_best_of: 1,
    semifinal_best_of: 1,
    final_best_of: 1,
    third_place_mode: 'none',
    ...extra,
  })

  const createCompetition = async (name, extra = {}, owner = tournamentId) => {
    const response = await apiRequest(page, {
      method: 'POST',
      path: `/tournaments/${owner}/competitions`,
      expectedStatus: 201,
      data: competitionData(name, extra),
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
        data: { set_number: index + 1, player1_score: 11, player2_score: 0 },
      })
    }
  }

  const bracketOf = async (competitionId) => {
    const response = await apiRequest(page, { path: `/competitions/${competitionId}/bracket`, expectedStatus: 200 })

    return response.body.data
  }

  const openGames = (data) => (data.games ?? []).filter((game) => (
    game.is_bye === false
    && (game.status === 'pending' || game.status === 'in_progress')
    && game.side1
    && game.side2
  ))

  const createBracket = async (competitionId) => {
    const response = await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${competitionId}/bracket`,
      expectedStatus: 201,
      data: {},
    })

    return response.body.data.id
  }

  const createGroups = async (competitionId, members) => {
    const ids = []

    for (const [index, players] of members.entries()) {
      const group = await apiRequest(page, {
        method: 'POST',
        path: `/competitions/${competitionId}/groups`,
        expectedStatus: 201,
        data: { name: `Grupo ${String.fromCharCode(65 + index)}` },
      })

      for (const playerId of players) {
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
      ids.push(group.body.data.id)
    }

    return ids
  }

  const competitionGames = async (competitionId) => {
    const response = await apiRequest(page, { path: `/competitions/${competitionId}/games`, expectedStatus: 200 })

    return response.body.data
  }

  const groupsId = await createCompetition(GROUPS, { format: 'groups_knockout', third_place_mode: 'playoff' })
  const awaitingId = await createCompetition(AWAITING, { format: 'groups_knockout' })
  const knockoutId = await createCompetition(KNOCKOUT, { third_place_mode: 'playoff' })
  const doneId = await createCompetition(DONE, { third_place_mode: 'playoff' })
  const doneGroupsId = await createCompetition(DONE_GROUPS, { format: 'groups_knockout' })
  const upcomingId = await createCompetition(UPCOMING)

  for (const name of FILLERS) {
    await createCompetition(name)
  }

  const notPlayedId = await createCompetition(NOT_PLAYED, { format: 'groups_knockout' }, closed.body.data.id)
  const names = ['Ana García', 'Beto López', 'Carla Díaz', 'Diego Suárez', 'Elisa Morales', 'Franco Navarro', 'Greta Ortiz', 'Hugo Paz']
  const players = []

  for (const name of names) {
    const [first, last] = name.split(' ')
    players.push(await createPlayer(first, last))
  }

  for (const playerId of players) {
    await register(groupsId, playerId)
    await register(knockoutId, playerId)
  }

  for (const playerId of players.slice(0, 4)) {
    await register(awaitingId, playerId)
    await register(doneId, playerId)
    await register(doneGroupsId, playerId)
  }

  await createGroups(groupsId, [players.slice(0, 4), players.slice(4, 8)])
  const liveGroupGames = await competitionGames(groupsId)
  await finish(liveGroupGames[0])
  await finish(liveGroupGames[liveGroupGames.length - 1])

  await createGroups(awaitingId, [players.slice(0, 2), players.slice(2, 4)])

  for (const game of await competitionGames(awaitingId)) {
    await finish(game)
  }

  await createGroups(doneGroupsId, [players.slice(0, 2), players.slice(2, 4)])

  for (const game of await competitionGames(doneGroupsId)) {
    await finish(game)
  }

  await createBracket(doneGroupsId)

  for (const game of openGames(await bracketOf(doneGroupsId))) {
    await finish(game)
  }

  const knockoutBracketId = await createBracket(knockoutId)

  for (const game of openGames(await bracketOf(knockoutId))) {
    await finish(game)
  }

  await apiRequest(page, { method: 'POST', path: `/brackets/${knockoutBracketId}/next-round`, expectedStatus: 201 })

  const doneBracketId = await createBracket(doneId)

  for (const game of openGames(await bracketOf(doneId))) {
    await finish(game)
  }

  await apiRequest(page, { method: 'POST', path: `/brackets/${doneBracketId}/next-round`, expectedStatus: 201 })

  for (const game of openGames(await bracketOf(doneId))) {
    await finish(game)
  }

  await apiRequest(page, { method: 'POST', path: `/tournaments/${tournamentId}/publish`, expectedStatus: 200 })
  await apiRequest(page, { method: 'POST', path: `/tournaments/${closed.body.data.id}/publish`, expectedStatus: 200 })
  await apiRequest(page, { method: 'POST', path: `/tournaments/${closed.body.data.id}/close`, expectedStatus: 200 })

  const publicCompetition = async (competitionId, owner = publicId) => {
    const response = await apiRequest(page, {
      path: `/public/tournaments/${owner}/competitions/${competitionId}`,
      expectedStatus: 200,
      auth: false,
    })

    return response.body.data
  }

  const states = {
    groups: await publicCompetition(groupsId),
    awaiting: await publicCompetition(awaitingId),
    knockout: await publicCompetition(knockoutId),
    done: await publicCompetition(doneId),
    doneGroups: await publicCompetition(doneGroupsId),
    upcoming: await publicCompetition(upcomingId),
    notPlayed: await publicCompetition(notPlayedId, closedPublicId),
  }
  const stateOf = (data) => `${data.status?.code}:${data.stage?.code ?? ''}`

  expect(stateOf(states.groups)).toBe('in_progress:group_stage')
  expect(stateOf(states.awaiting)).toBe('in_progress:awaiting_knockout')
  expect(stateOf(states.knockout)).toBe('in_progress:knockout')
  expect(stateOf(states.done)).toBe('completed:')
  expect(stateOf(states.doneGroups)).toBe('completed:')
  expect(stateOf(states.upcoming)).toBe('upcoming:')
  expect(stateOf(states.notPlayed)).toBe('not_played:')

  const anonymous = await browser.newContext({ baseURL: process.env.E2E_BASE_URL })
  await anonymous.addInitScript(() => localStorage.setItem('theme', 'light'))
  const visitor = await anonymous.newPage()
  const homePath = `/p/${publicId}`
  const knockoutPath = `/p/${publicId}/competitions/${knockoutId}`
  const groupsPath = `/p/${publicId}/competitions/${groupsId}`
  const doneGroupsPath = `/p/${publicId}/competitions/${doneGroupsId}`

  const measures = { label: MEASURE_LABEL, sheet: {}, scroll: {} }

  for (const viewport of MEASURE ? MOBILE : []) {
    await visitor.setViewportSize({ width: viewport.width, height: viewport.height })
    await visitor.goto(`${knockoutPath}?section=knockout`)
    await expect(visitor.locator('[data-game-key]').first()).toBeVisible()
    measures.sheet[`${viewport.name}-rounds`] = await measureSheet(visitor)
    await visitor.goto(`${knockoutPath}?section=knockout&view=bracket`)
    await expect(visitor.locator('[data-bracket-scroller]')).toBeVisible()
    measures.sheet[`${viewport.name}-bracket`] = await measureSheet(visitor)
    await visitor.goto(`${groupsPath}?section=groups`)
    await expect(visitor.locator('table').first()).toBeVisible()
    measures.sheet[`${viewport.name}-groups`] = await measureSheet(visitor)
    await visitor.goto(`${doneGroupsPath}?section=knockout`)
    await expect(visitor.locator('[data-game-key]').first()).toBeVisible()
    measures.sheet[`${viewport.name}-four-tabs`] = await measureSheet(visitor)
  }

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(homePath)
  const lastCard = visitor.getByRole('link', { name: new RegExp(FILLERS[FILLERS.length - 1]) })
  await expect(lastCard).toBeVisible()
  await lastCard.scrollIntoViewIfNeeded()
  const before = await visitor.evaluate(() => Math.round(window.scrollY))
  await lastCard.click()
  await expect(visitor.getByRole('heading', { level: 1, name: FILLERS[FILLERS.length - 1] })).toBeVisible()
  const opened = await visitor.evaluate(() => Math.round(window.scrollY))
  await visitor.goBack()
  await expect(visitor.getByRole('heading', { level: 1, name: TOURNAMENT })).toBeVisible()
  await visitor.waitForTimeout(600)
  const returned = await visitor.evaluate(() => Math.round(window.scrollY))
  const lastVisible = await lastCard.evaluate((node) => {
    const rect = node.getBoundingClientRect()

    return rect.top >= 0 && rect.bottom <= window.innerHeight
  })
  await visitor.goForward()
  await expect(visitor.getByRole('heading', { level: 1, name: FILLERS[FILLERS.length - 1] })).toBeVisible()
  const forward = await visitor.evaluate(() => Math.round(window.scrollY))
  await visitor.goBack()
  await expect(visitor.getByRole('heading', { level: 1, name: TOURNAMENT })).toBeVisible()
  await visitor.waitForTimeout(600)
  const returnedAgain = await visitor.evaluate(() => Math.round(window.scrollY))
  const restoration = await visitor.evaluate(() => history.scrollRestoration)
  measures.scroll = { before, opened, returned, lastVisible, forward, returnedAgain, restoration }

  if (MEASURE) {
    await writeFile(join(REVIEW_DIR, `measure-${MEASURE_LABEL}.json`), JSON.stringify(measures, null, 2))
  }

  if (MEASURE_ONLY) {
    console.log(JSON.stringify(measures))
  }

  if (MEASURE_ONLY) {
    await anonymous.close()

    return
  }

  const publicRequests = []
  const authRequests = []

  visitor.on('request', (request) => {
    const url = request.url()

    if (/\/api\/v1\/public\//.test(url)) {
      publicRequests.push(url)
    }

    if (/8180|\/realms\/|openid-connect/.test(url)) {
      authRequests.push(url)
    }
  })

  const query = () => Object.fromEntries(new URL(visitor.url()).searchParams.entries())
  const countRequests = (pattern) => publicRequests.filter((url) => pattern.test(url)).length
  const tab = (name) => visitor.getByRole('tab', { name, exact: true })
  const progress = visitor.locator('[data-public-progress]')
  const groupSelect = visitor.getByLabel('Grupo', { exact: true })
  const notice = visitor.getByRole('alert')
  const expectTitle = async (pattern) => {
    await expect.poll(() => visitor.title()).toMatch(pattern)
  }
  const shot = async (name) => {
    await visitor.screenshot({ path: join(REVIEW_DIR, `${name}.png`), fullPage: true })
  }
  const publicGroups = async (competitionId) => {
    const response = await apiRequest(page, {
      path: `/public/tournaments/${publicId}/competitions/${competitionId}/groups`,
      expectedStatus: 200,
      auth: false,
    })

    return response.body.data
  }
  const publicBracket = async (competitionId) => {
    const response = await apiRequest(page, {
      path: `/public/tournaments/${publicId}/competitions/${competitionId}/bracket`,
      expectedStatus: 200,
      auth: false,
    })

    return response.body.data
  }

  const liveGroups = await publicGroups(groupsId)
  const awaitingGroups = await publicGroups(awaitingId)
  const knockoutBracket = await publicBracket(knockoutId)
  const [groupA, groupB] = liveGroups.map((group) => String(group.id))
  const semifinal = knockoutBracket.rounds[1].matches[0]
  const thirdPlace = knockoutBracket.third_place?.match
  const lastRound = String(knockoutBracket.rounds[knockoutBracket.rounds.length - 1].number)
  const semifinalRound = String(knockoutBracket.rounds[1].number)

  expect(liveGroups).toHaveLength(2)
  expect(semifinal?.slot).toBeTruthy()
  expect(thirdPlace?.slot).toBeTruthy()

  // Títulos públicos y portada.
  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(homePath)
  await expect(visitor.getByRole('heading', { level: 1, name: TOURNAMENT })).toBeVisible()
  await expectTitle(new RegExp(`^${TOURNAMENT} \\| Torneos TDM$`))
  expect(await visitor.evaluate(() => document.documentElement.lang)).toBe('es')

  // Menú «Más opciones»: Escape, clic afuera y foco.
  const more = visitor.getByRole('button', { name: 'Más opciones' })
  const admin = visitor.getByRole('link', { name: 'Administración' })
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await expect(more).toHaveAttribute('aria-controls', 'public-more-options')
  await expect(admin).toBeHidden()
  await more.click()
  await expect(admin).toBeVisible()
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await visitor.keyboard.press('Escape')
  await expect(admin).toBeHidden()
  await expect(more).toBeFocused()
  await more.click()
  await expect(admin).toBeVisible()
  await visitor.getByRole('heading', { level: 1, name: TOURNAMENT }).click()
  await expect(admin).toBeHidden()
  await more.click()
  await admin.focus()
  await visitor.keyboard.press('Shift+Tab')
  await expect(more).toBeFocused()
  await expect(admin).toBeVisible()
  await visitor.keyboard.press('Escape')
  await expect(admin).toBeHidden()
  await expect(visitor.locator('#public-more-options a')).toHaveAttribute('href', '/tournaments')

  // Resumen orientado a la etapa y acciones por estado.
  const openSheet = async (competitionId, owner = publicId) => {
    await visitor.goto(`/p/${owner}/competitions/${competitionId}`)
    await expect(visitor.getByRole('heading', { level: 1 })).toBeVisible()
  }

  await openSheet(groupsId)
  await expectTitle(new RegExp(`^${GROUPS}( · [^|]+)? \\| ${TOURNAMENT} \\| Torneos TDM$`))
  await expect(progress).toContainText('Se está jugando la fase de grupos.')
  await shot('390x844-light-summary-groups')
  await progress.getByRole('button', { name: 'Ver grupos' }).click()
  await expect.poll(() => query().section).toBe('groups')
  await expect.poll(() => query().group).toBe(groupA)

  await openSheet(awaitingId)
  await expect(progress).toContainText('La fase de grupos terminó. Las eliminatorias todavía no comenzaron.')
  await progress.getByRole('button', { name: 'Ver grupos' }).click()
  await expect.poll(() => query().section).toBe('groups')

  await openSheet(knockoutId)
  await expect(progress).toContainText('Se están jugando las eliminatorias.')
  await progress.getByRole('button', { name: 'Ver eliminatorias' }).click()
  await expect.poll(() => query().section).toBe('knockout')
  await expect(visitor.locator('[data-game-key]').first()).toBeVisible()

  await openSheet(doneId)
  await expect(progress).toContainText('La competencia finalizó.')
  await shot('390x844-light-summary-done')
  await progress.getByRole('button', { name: 'Ver resultados' }).click()
  await expect.poll(() => query().section).toBe('results')
  await expect(visitor.getByRole('heading', { name: 'Resultados finales' })).toBeVisible()

  await openSheet(upcomingId)
  await expect(progress).toContainText('La competencia todavía no comenzó.')
  await expect(progress.getByRole('button')).toHaveCount(0)

  // Competencia no disputada.
  await openSheet(notPlayedId, closedPublicId)
  await expect(progress).toContainText('Esta competencia no se disputó.')
  await expect(progress.getByRole('button')).toHaveCount(0)
  await tab('Grupos').click()
  await expect(visitor.getByText('Esta competencia no se disputó. No hay grupos para consultar.')).toBeVisible()
  await expect(visitor.getByText('Todavía no hay grupos para consultar.')).toHaveCount(0)
  await shot('390x844-light-not-played-groups')
  await tab('Eliminatorias').click()
  await expect(visitor.getByText('Esta competencia no se disputó. No hay llave eliminatoria para consultar.')).toBeVisible()

  // Grupo → Resumen → mismo grupo, sin GET extra.
  publicRequests.length = 0
  await openSheet(groupsId)
  await tab('Grupos').click()
  await expect(groupSelect).toHaveValue(groupA)
  await groupSelect.selectOption(groupB)
  await expect.poll(() => query().group).toBe(groupB)
  await tab('Resumen').click()
  await expect(progress).toBeVisible()
  await tab('Grupos').click()
  await expect.poll(() => query().group).toBe(groupB)
  await expect(groupSelect).toHaveValue(groupB)
  await visitor.goBack()
  await expect(progress).toBeVisible()
  await visitor.goBack()
  await expect.poll(() => query().group).toBe(groupB)
  await expect(groupSelect).toHaveValue(groupB)
  expect(countRequests(/\/groups(?:\?|$)/)).toBe(1)

  // La URL explícita manda sobre lo recordado.
  await visitor.goto(`${groupsPath}?section=groups&group=${groupA}`)
  await expect(groupSelect).toHaveValue(groupA)
  await visitor.reload()
  await expect(groupSelect).toHaveValue(groupA)
  expect(query().group).toBe(groupA)

  // Cambio de competencia sin heredar estado.
  await groupSelect.selectOption(groupB)
  await expect.poll(() => query().group).toBe(groupB)
  await visitor.getByRole('link', { name: 'Volver al torneo' }).click()
  await visitor.getByRole('link', { name: new RegExp(AWAITING) }).click()
  await tab('Grupos').click()
  await expect.poll(() => query().group).toBe(String(awaitingGroups[0].id))
  await visitor.goBack()
  await visitor.goBack()
  await expect(visitor.getByRole('heading', { level: 1, name: TOURNAMENT })).toBeVisible()
  await visitor.goBack()
  await expect.poll(() => query().group).toBe(groupB)

  // Llave → Resultados → misma presentación.
  await visitor.goto(`${doneGroupsPath}?section=knockout`)
  await expect(visitor.locator('[data-game-key]').first()).toBeVisible()
  await tab('Llave').click()
  await expect.poll(() => query().view).toBe('bracket')
  await tab('Resultados').click()
  await expect(visitor.getByRole('heading', { name: 'Resultados finales' })).toBeVisible()
  await tab('Eliminatorias').click()
  await expect.poll(() => query().view).toBe('bracket')
  await expect(visitor.locator('[data-bracket-scroller]')).toBeVisible()

  // Resultados: campeón, encabezado sin conteo y bandas.
  await tab('Resultados').click()
  const resultsHeader = visitor.locator('section[aria-labelledby="public-results-heading"] > header')
  await expect(resultsHeader).toHaveText('Resultados finales')
  await expect(visitor.locator('[data-place="champion"]')).toBeVisible()
  await visitor.goto(`/p/${publicId}/competitions/${doneId}?section=results`)
  await expect(visitor.locator('[data-place="champion"]')).toBeVisible()
  const bands = await visitor.locator('tbody tr').evaluateAll((rows) => rows.map((row) => row.dataset.bandStart))
  expect(bands.length).toBeGreaterThan(0)
  expect(bands[0]).toBe('false')
  expect(bands[1]).toBe('false')
  await shot('390x844-light-results')

  // Partido desde la llave → Por rondas → Atrás vuelve a la llave y al partido.
  publicRequests.length = 0
  await visitor.goto(`${knockoutPath}?section=knockout&view=bracket`)
  const scroller = visitor.locator('[data-bracket-scroller]')
  await expect(scroller).toBeVisible()
  await expect(scroller).toHaveAttribute('role', 'region')
  await expect(scroller).toHaveAttribute('aria-label', 'Llave eliminatoria')
  await scroller.evaluate((node) => {
    node.scrollLeft = node.scrollWidth
  })
  const origin = visitor.locator(`[data-bracket-scroller] [data-slot="${semifinal.slot}"]`)
  await origin.scrollIntoViewIfNeeded()
  await origin.click()
  await expect.poll(() => query().view).toBeUndefined()
  await expect.poll(() => query().round).toBe(semifinalRound)
  await expect(visitor.locator(`[data-game-key="${semifinal.slot}"]`)).toBeFocused()
  await visitor.goBack()
  await expect.poll(() => query().view).toBe('bracket')
  await expect.poll(() => query().round).toBe(semifinalRound)
  await expect(origin).toBeFocused()
  const originVisible = async (locator) => locator.evaluate((node) => {
    const card = node.getBoundingClientRect()
    const box = document.querySelector('[data-bracket-scroller]').getBoundingClientRect()

    return card.left >= box.left - 2 && card.right <= box.right + 2 && card.top >= 0 && card.bottom <= window.innerHeight
  })
  expect(await originVisible(origin)).toBe(true)
  await shot('390x844-light-bracket-return')

  await scroller.evaluate((node) => {
    node.scrollLeft = 0
  })
  const third = visitor.locator(`[data-slot="${thirdPlace.slot}"]`)
  await third.scrollIntoViewIfNeeded()
  await third.click()
  await expect.poll(() => query().round).toBe(lastRound)
  await expect(visitor.locator(`[data-game-key="${thirdPlace.slot}"]`)).toBeFocused()
  await expect(visitor.getByRole('heading', { name: 'Tercer puesto' })).toBeVisible()
  await visitor.goBack()
  await expect.poll(() => query().view).toBe('bracket')
  await expect.poll(() => query().round).toBe(lastRound)
  await expect(third).toBeFocused()
  await visitor.goForward()
  await expect.poll(() => query().view).toBeUndefined()
  expect(countRequests(/\/bracket(?:\?|$)/)).toBe(1)

  // «Por definir» en Por rondas y en la llave.
  await visitor.goto(`${knockoutPath}?section=knockout&round=${lastRound}`)
  await expect(visitor.locator('[data-game-key]').first()).toContainText('Por definir')
  await expect(visitor.getByText('Proyectado')).toHaveCount(0)
  await visitor.goto(`${knockoutPath}?section=knockout&round=${lastRound}&view=bracket`)
  const finalCard = visitor.locator(`[data-bracket-round="${lastRound}"] [data-slot]`).first()
  await expect(finalCard).toContainText('Por definir')
  expect(await finalCard.evaluate((node) => getComputedStyle(node).borderTopStyle)).toBe('dashed')

  // URL directa y F5 conservan ronda y presentación.
  await visitor.goto(`${knockoutPath}?section=knockout&round=1&view=bracket`)
  await expect(visitor.locator('[data-bracket-round="1"]')).toHaveAttribute('data-selected', 'true')
  await visitor.reload()
  await expect(visitor.locator('[data-bracket-round="1"]')).toHaveAttribute('data-selected', 'true')
  expect(query()).toMatchObject({ section: 'knockout', round: '1', view: 'bracket' })

  // La modalidad se conserva al volver al torneo.
  await visitor.goto(`${groupsPath}?modality=singles`)
  await progress.getByRole('button', { name: 'Ver grupos' }).click()
  await expect.poll(() => query().modality).toBe('singles')
  await expect(visitor.getByRole('link', { name: 'Volver al torneo' })).toHaveAttribute('href', `${homePath}?modality=singles`)

  // Errores simulados: 500 frente a red, malformado frente a vacío.
  await visitor.waitForTimeout(RATE_WINDOW_MS)
  const GROUPS_ROUTE = /\/api\/v1\/public\/tournaments\/[^/]+\/competitions\/\d+\/groups(?:\?|$)/
  const COMPETITION_ROUTE = /\/api\/v1\/public\/tournaments\/[^/]+\/competitions\/\d+(?:\?|$)/
  const groupsSection = `${groupsPath}?section=groups`

  await visitor.route(GROUPS_ROUTE, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }))
  await visitor.goto(groupsSection)
  await expect(notice).toContainText('No se pudo completar la consulta')
  await expect(notice).toContainText('No se pudieron consultar los grupos de esta competencia.')
  await expect(notice).not.toContainText('Sin conexión')
  await shot('390x844-light-error-server')
  await visitor.unroute(GROUPS_ROUTE)
  await notice.getByRole('button', { name: 'Reintentar' }).click()
  await expect(groupSelect).toBeVisible()

  await visitor.route(GROUPS_ROUTE, (route) => route.abort('failed'))
  await visitor.goto(groupsSection)
  await expect(notice).toContainText('Sin conexión')
  await expect(notice).toContainText('No hay conexión para consultar los grupos.')
  await shot('390x844-light-error-network')
  await visitor.unroute(GROUPS_ROUTE)

  await visitor.route(GROUPS_ROUTE, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ data: [{ id: 'x', name: 3 }] }),
  }))
  await visitor.goto(groupsSection)
  await expect(notice).toHaveAttribute('data-error-kind', 'malformed')
  await expect(visitor.getByText('Todavía no hay grupos para consultar.')).toHaveCount(0)
  await visitor.unroute(GROUPS_ROUTE)

  await visitor.route(GROUPS_ROUTE, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ data: [] }),
  }))
  await visitor.goto(groupsSection)
  await expect(visitor.getByText('Todavía no hay grupos para consultar.')).toBeVisible()
  await expect(notice).toHaveCount(0)
  await visitor.unroute(GROUPS_ROUTE)

  await visitor.route(COMPETITION_ROUTE, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ data: null }),
  }))
  await visitor.goto(groupsPath)
  await expect(notice).toContainText('No se pudo completar la consulta')
  await expect(visitor.getByText('Consulta no disponible')).toHaveCount(0)
  await visitor.unroute(COMPETITION_ROUTE)

  // Dirección pública inexistente: sin inicio de sesión.
  authRequests.length = 0

  for (const path of [`/p/${publicId}/inexistente`, '/p', `/p/${publicId}/competitions/${groupsId}/extra`]) {
    await visitor.goto(path)
    await expect(visitor.getByRole('heading', { level: 1, name: 'Consulta no disponible' })).toBeVisible()
    expect(new URL(visitor.url()).pathname).toBe(path)
    await expectTitle(/^Consulta no disponible \| Torneos TDM$/)
  }

  await shot('390x844-light-public-unavailable')
  expect(authRequests).toEqual([])

  // Las rutas administrativas siguen protegidas.
  const adminPage = await anonymous.newPage()
  await adminPage.goto('/tournaments')
  await adminPage.waitForURL(/\/realms\//)
  await adminPage.close()

  await anonymous.close()

  if (!VISUAL) {
    return
  }

  const views = [
    ['home', homePath, 'h1'],
    ['summary', groupsPath, '[data-public-progress]'],
    ['four-tabs', doneGroupsPath, '[data-public-progress]'],
    ['groups', `${groupsPath}?section=groups`, 'table'],
    ['rounds', `${knockoutPath}?section=knockout&round=${semifinalRound}`, '[data-game-key]'],
    ['bracket', `${knockoutPath}?section=knockout&view=bracket`, '[data-bracket-scroller]'],
    ['results', `${doneGroupsPath}?section=results`, '[data-place="champion"]'],
    ['not-played', `/p/${closedPublicId}/competitions/${notPlayedId}?section=groups`, '[role="status"]'],
    ['error', `${groupsPath}?section=groups`, '[role="alert"]', true],
    ['unavailable', `/p/${publicId}/inexistente`, 'h1'],
  ]
  const VIEWPORTS = [
    ...MOBILE,
    { name: '768x1024', width: 768, height: 1024 },
    { name: '1366x768', width: 1366, height: 768 },
    { name: '1920x1080', width: 1920, height: 1080 },
  ]
  const overflow = []
  let budget = 0

  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ baseURL: process.env.E2E_BASE_URL })
    await context.addInitScript((value) => localStorage.setItem('theme', value), theme)
    const viewer = await context.newPage()
    viewer.on('request', (request) => {
      if (/\/api\/v1\/public\//.test(request.url())) {
        budget += 1
      }
    })

    for (const viewport of VIEWPORTS) {
      await viewer.setViewportSize({ width: viewport.width, height: viewport.height })

      for (const [name, path, ready, failing] of views) {
        if (budget > 90) {
          await viewer.waitForTimeout(RATE_WINDOW_MS)
          budget = 0
        }

        if (failing) {
          await viewer.route(/\/api\/v1\/public\/tournaments\/[^/]+\/competitions\/\d+\/groups(?:\?|$)/, (route) => (
            route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
          ))
        }

        await viewer.goto(path)
        await expect(viewer.locator(ready).first()).toBeVisible()
        await viewer.waitForTimeout(150)

        if (failing) {
          await viewer.unrouteAll()
        }

        const wide = await viewer.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)

        if (wide) {
          overflow.push(`${viewport.name}-${theme}-${name}`)
        }

        await viewer.screenshot({ path: join(REVIEW_DIR, `${viewport.name}-${theme}-${name}.png`), fullPage: true })
      }
    }

    await context.close()
  }

  expect(overflow).toEqual([])
  await publishReview(REVIEW_DIR)
})