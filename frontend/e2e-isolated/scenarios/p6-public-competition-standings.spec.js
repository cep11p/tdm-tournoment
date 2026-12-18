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
const REVIEW_DIR = process.env.PUB004F_REVIEW_DIR || '/home/charss/tdm-review/pub-004f-ui'
const TOURNAMENT = 'Copa pública de posiciones'
const GROUPS_ROUTE = /\/api\/v1\/public\/tournaments\/[^/]+\/competitions\/\d+\/groups(?:\?|$)/
const LABELS = {
  pending: 'Por definir',
  qualifying_zone: 'Zona de clasificación',
  pending_tiebreak: 'Desempate pendiente',
  qualified: 'Clasificado',
  not_qualified: 'No clasificado',
}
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

async function publishReview(dir) {
  const summary = join(dir, 'review-summary')
  await mkdir(summary, { recursive: true })
  const picks = [
    ['390x844-light-provisional.png', '01-mobile-provisional.png'],
    ['390x844-light-defined.png', '02-mobile-defined.png'],
    ['390x844-light-tiebreak.png', '03-mobile-tiebreak.png'],
    ['390x844-dark-doubles.png', '04-mobile-dark-doubles.png'],
    ['360x800-light-withdrawal.png', '05-mobile-withdrawal.png'],
    ['1366x768-dark-defined.png', '06-desktop-dark-defined.png'],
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
    fit("390x844-light-provisional.png", 390),
    fit("390x844-dark-doubles.png", 390),
    fit("360x800-light-withdrawal.png", 360),
], f"{summary}/mobile-review.png")
row([
    fit("1366x768-light-defined.png", 680),
    fit("1366x768-dark-defined.png", 680),
], f"{summary}/desktop-review.png")
`, dir, summary])
}

test('P6: posiciones y clasificación públicas de un grupo', async ({ page, browser }) => {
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

  const createCompetition = async (name, type, qualified) => {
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
        qualified_per_group: qualified,
        group_stage_best_of: 1,
        knockout_stage_best_of: 1,
        semifinal_best_of: 1,
        final_best_of: 1,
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
    const players = []

    for (const [first, last] of people) {
      const playerId = await createPlayer(first, last)

      players.push({ first, playerId })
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

    if (people.length >= 2) {
      await apiRequest(page, {
        method: 'POST',
        path: `/groups/${groupId}/round-robin-games`,
        expectedStatus: 201,
      })
    }

    return players
  }

  const gamesOf = async (competitionId, groupId) => {
    const listed = await apiRequest(page, {
      path: `/competitions/${competitionId}/games`,
      expectedStatus: 200,
    })

    return listed.body.data.filter((game) => game.group_id === groupId)
  }

  const play = async (games, left, right, winner) => {
    const game = games.find((item) => {
      const names = [item.player1?.first_name, item.player2?.first_name]

      return names.includes(left) && names.includes(right)
    })

    expect(game?.id, `${left} vs ${right}`).toBeTruthy()
    const winnerIsFirst = game.player1.first_name === winner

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

  const mainId = await createCompetition('Singles con posiciones', 'singles', 2)
  const doublesId = await createCompetition('Dobles con posiciones', 'doubles', 2)
  const crossingId = await createCompetition('Empate que cruza el corte', 'singles', 2)
  const insideId = await createCompetition('Empate dentro del corte', 'singles', 3)
  const outsideId = await createCompetition('Empate fuera del corte', 'singles', 1)
  const openId = await createGroup(mainId, 'Zona abierta')
  const closedId = await createGroup(mainId, 'Zona cerrada')
  const singleId = await createGroup(mainId, 'Un integrante')
  const withdrawalId = await createGroup(mainId, 'Por baja')
  const disqualifiedId = await createGroup(mainId, 'Afuera')
  // Completar 8 grupos sin alterar el corte de dos clasificados en las zonas evaluadas.
  for (let index = 6; index <= 8; index += 1) {
    await createGroup(mainId, `Zona ${index}`)
  }

  await enroll(mainId, openId, [['Ana', 'Fernández'], ['Beto', 'López'], ['Ciro', 'Rival']])
  await enroll(mainId, closedId, [['Dora', 'Norte'], ['Eva', 'Sur'], ['Fabi', 'Este']])
  await enroll(mainId, singleId, [['Nora', 'Sola']])
  const withdrawnPlayers = await enroll(mainId, withdrawalId, [['Gala', 'Activa'], ['Hugo', 'Baja']])
  const disqualifiedPlayers = await enroll(mainId, disqualifiedId, [['Irene', 'Queda'], ['Juan', 'Fuera']])

  const closedGames = await gamesOf(mainId, closedId)
  expect(closedGames).toHaveLength(3)
  await play(closedGames, 'Dora', 'Eva', 'Dora')
  await play(closedGames, 'Dora', 'Fabi', 'Dora')
  await play(closedGames, 'Eva', 'Fabi', 'Eva')

  await apiRequest(page, {
    method: 'POST',
    path: `/groups/${withdrawalId}/player-status`,
    expectedStatus: 201,
    data: { player_id: withdrawnPlayers.find((player) => player.first === 'Hugo').playerId, status: 'withdrawn' },
  })
  await apiRequest(page, {
    method: 'POST',
    path: `/groups/${disqualifiedId}/player-status`,
    expectedStatus: 201,
    data: { player_id: disqualifiedPlayers.find((player) => player.first === 'Juan').playerId, status: 'disqualified' },
  })

  const pairPlayers = [
    await createPlayer('Valentina', 'Fernández del Valle'),
    await createPlayer('Martina', 'Alonso de los Ríos'),
    await createPlayer('Sofía', 'Benítez'),
    await createPlayer('Lucía', 'Castro'),
  ]
  const doublesGroupId = await createGroup(doublesId, 'Parejas largas')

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

  await apiRequest(page, {
    method: 'POST',
    path: `/groups/${doublesGroupId}/round-robin-games`,
    expectedStatus: 201,
  })
  const doublesGames = await gamesOf(doublesId, doublesGroupId)

  expect(doublesGames).toHaveLength(1)
  await apiRequest(page, {
    method: 'POST',
    path: `/games/${doublesGames[0].id}/sets`,
    expectedStatus: 200,
    data: { set_number: 1, player1_score: 11, player2_score: 8 },
  })

  const crossingGroupId = await createGroup(crossingId, 'Cruce')
  const insideGroupId = await createGroup(insideId, 'Interno')
  const outsideGroupId = await createGroup(outsideId, 'Externo')

  await enroll(crossingId, crossingGroupId, [['Lía', 'Uno'], ['Mario', 'Dos'], ['Nuria', 'Tres']])
  await enroll(insideId, insideGroupId, [['Omar', 'Uno'], ['Pía', 'Dos'], ['Quintín', 'Tres']])
  await enroll(outsideId, outsideGroupId, [['Rita', 'Líder'], ['Sara', 'A'], ['Teo', 'B'], ['Ulises', 'C']])

  const crossingGames = await gamesOf(crossingId, crossingGroupId)
  const insideGames = await gamesOf(insideId, insideGroupId)
  const outsideGames = await gamesOf(outsideId, outsideGroupId)

  expect(crossingGames).toHaveLength(3)
  expect(insideGames).toHaveLength(3)
  expect(outsideGames).toHaveLength(6)
  await play(crossingGames, 'Lía', 'Mario', 'Lía')
  await play(crossingGames, 'Mario', 'Nuria', 'Mario')
  await play(crossingGames, 'Nuria', 'Lía', 'Nuria')
  await play(insideGames, 'Omar', 'Pía', 'Omar')
  await play(insideGames, 'Pía', 'Quintín', 'Pía')
  await play(insideGames, 'Quintín', 'Omar', 'Quintín')
  await play(outsideGames, 'Rita', 'Sara', 'Rita')
  await play(outsideGames, 'Rita', 'Teo', 'Rita')
  await play(outsideGames, 'Rita', 'Ulises', 'Rita')
  await play(outsideGames, 'Sara', 'Teo', 'Sara')
  await play(outsideGames, 'Teo', 'Ulises', 'Teo')
  await play(outsideGames, 'Ulises', 'Sara', 'Ulises')

  await apiRequest(page, {
    method: 'POST',
    path: `/tournaments/${tournamentId}/publish`,
    expectedStatus: 200,
  })

  const loadGroup = async (competitionId, groupId) => {
    const response = await apiRequest(page, {
      path: `/public/tournaments/${publicId}/competitions/${competitionId}/groups`,
      expectedStatus: 200,
      auth: false,
    })
    const group = response.body.data.find((item) => item.id === groupId)

    expect(group).toBeTruthy()

    return group
  }

  const open = await loadGroup(mainId, openId)
  const closed = await loadGroup(mainId, closedId)
  const single = await loadGroup(mainId, singleId)
  const withdrawal = await loadGroup(mainId, withdrawalId)
  const disqualified = await loadGroup(mainId, disqualifiedId)
  const doubles = await loadGroup(doublesId, doublesGroupId)
  const crossing = await loadGroup(crossingId, crossingGroupId)
  const inside = await loadGroup(insideId, insideGroupId)
  const outside = await loadGroup(outsideId, outsideGroupId)

  expect(open.standings.provisional).toBe(true)
  expect(open.standings.rows.some((row) => row.qualification === 'qualifying_zone')).toBe(true)
  expect(open.standings.rows.some((row) => row.qualification === 'qualified')).toBe(false)
  expect(closed.standings.provisional).toBe(false)
  expect(closed.standings.pending_tiebreak).toBe(false)
  expect(closed.standings.rows.map((row) => row.qualification)).toEqual(['qualified', 'qualified', 'not_qualified'])
  expect(single.standings.provisional).toBe(true)
  expect(single.standings.rows[0].qualification).toBe('pending')
  expect(withdrawal.standings.rows.map((row) => row.qualification).sort()).toEqual(['ineligible', 'qualified'])
  expect(disqualified.standings.rows.map((row) => row.qualification).sort()).toEqual(['ineligible', 'qualified'])
  expect(crossing.standings.pending_tiebreak).toBe(true)
  expect(crossing.standings.rows.every((row) => row.qualification === 'pending_tiebreak')).toBe(true)
  expect(inside.standings.pending_tiebreak).toBe(true)
  expect(inside.standings.rows.every((row) => row.qualification === 'qualified')).toBe(true)
  expect(outside.standings.pending_tiebreak).toBe(true)
  expect(outside.standings.rows[0].qualification).toBe('qualified')
  expect(outside.standings.rows.slice(1).every((row) => row.qualification === 'not_qualified')).toBe(true)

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
  const pathFor = (competitionId, groupId) => `/p/${publicId}/competitions/${competitionId}?section=groups&group=${groupId}`
  const table = () => visitor.getByRole('table', { name: 'Posiciones' })

  const expectRows = async (group) => {
    const names = new Map(group.participants.map((participant) => [participant.entry_id, participant.display_name]))
    const body = table().locator('tbody tr')

    await expect(body).toHaveCount(group.standings.rows.length)

    for (const [index, standing] of group.standings.rows.entries()) {
      const line = body.nth(index)
      const participant = group.participants.find((item) => item.entry_id === standing.entry_id)
      let label = LABELS[standing.qualification] ?? ''

      if (standing.qualification === 'ineligible') {
        label = participant?.status?.code === 'withdrawn' || participant?.status?.code === 'disqualified'
          ? participant.status.label
          : 'No elegible'
      }

      await expect(line.getByRole('rowheader')).toHaveText(String(standing.position))
      await expect(line.getByRole('cell').nth(1)).toHaveText(String(standing.played))
      await expect(line.getByRole('cell').nth(2)).toHaveText(String(standing.won))
      await expect(line.getByRole('cell').nth(3)).toHaveText(String(standing.lost))
      await expect(line).toContainText(names.get(standing.entry_id))
      if (label) {
        await expect(line).toContainText(label)
      }
    }
  }

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(`/p/${publicId}/competitions/${mainId}`)
  await expect(visitor.getByRole('heading', { name: 'Posiciones', exact: true })).toHaveCount(0)
  await expect(visitor.getByRole('heading', { name: 'Partidos' })).toHaveCount(0)
  await visitor.goto(pathFor(mainId, openId))
  await expect(visitor.getByRole('heading', { level: 3, name: 'Posiciones' })).toBeVisible()
  await expect(visitor.getByRole('heading', { level: 3, name: 'Partidos' })).toBeVisible()
  const standingsBox = await visitor.getByRole('heading', { level: 3, name: 'Posiciones' }).boundingBox()
  const matchesBox = await visitor.getByRole('heading', { level: 3, name: 'Partidos' }).boundingBox()

  expect(standingsBox.y).toBeLessThan(matchesBox.y)
  const headers = table().getByRole('columnheader')

  await expect(headers).toHaveText(['Pos', 'Participante', 'PJ', 'PG', 'PP'])
  await expect(headers.nth(0)).toHaveAccessibleName('Posición')
  await expect(headers.nth(2)).toHaveAccessibleName('Partidos jugados')
  await expect(headers.nth(3)).toHaveAccessibleName('Partidos ganados')
  await expect(headers.nth(4)).toHaveAccessibleName('Partidos perdidos')
  await expect(visitor.getByText('Tabla provisoria.')).toBeVisible()
  await expect(visitor.getByRole('list', { name: 'Participantes' })).toHaveCount(0)
  await expect(table().getByText('Zona de clasificación')).toHaveCount(
    open.standings.rows.filter((row) => row.qualification === 'qualifying_zone').length,
  )
  await expect(visitor.getByText('Clasificación definida.')).toHaveCount(0)
  await expect(visitor.getByText('Posiciones definitivas.')).toHaveCount(0)
  await expectRows(open)
  expect(callsFor(mainId)).toBe(1)

  const marked = groupRequests.length

  await visitor.getByRole('combobox', { name: 'Grupo' }).selectOption({ label: 'Un integrante' })
  await expect(visitor.getByText('Tabla provisoria.')).toBeVisible()
  await expect(table().getByText('Por definir')).toBeVisible()
  await expect(table().getByText('Clasificado', { exact: true })).toHaveCount(0)
  await expectRows(single)
  expect(groupRequests.length).toBe(marked)

  await visitor.getByRole('combobox', { name: 'Grupo' }).selectOption({ label: 'Zona cerrada' })
  await expect(visitor.getByText('Clasificación definida.')).toBeVisible()
  await expect(visitor.getByText('Tabla provisoria.')).toHaveCount(0)
  await expect(table().getByText('Clasificado', { exact: true })).toHaveCount(2)
  await expect(table().getByText('No clasificado', { exact: true })).toHaveCount(1)
  await expectRows(closed)
  await visitor.setViewportSize({ width: 390, height: 844 })
  await shot(visitor, '390x844-light-defined')
  await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-dark-defined')
  await visitor.setViewportSize({ width: 1366, height: 768 })
  await shot(visitor, '1366x768-dark-defined')
  await visitor.getByRole('button', { name: 'Activar modo claro', exact: true }).click()
  await shot(visitor, '1366x768-light-defined')

  await visitor.setViewportSize({ width: 360, height: 800 })
  await visitor.getByRole('combobox', { name: 'Grupo' }).selectOption({ label: 'Por baja' })
  await expect(table().getByText('Retirado', { exact: true })).toBeVisible()
  await expect(table().getByText('No clasificado')).toHaveCount(0)
  await expect(table().getByText('Clasificado', { exact: true })).toBeVisible()
  await expectRows(withdrawal)
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '360x800-light-withdrawal')
  expect(groupRequests.length).toBe(marked)

  await visitor.goto(pathFor(mainId, disqualifiedId))
  await expect(table().getByText('Descalificado', { exact: true })).toBeVisible()
  await expect(table().getByText('Clasificado', { exact: true })).toBeVisible()
  await expectRows(disqualified)
  const beforeReload = callsFor(mainId)

  await visitor.reload()
  await expect(table().getByText('Descalificado', { exact: true })).toBeVisible()
  expect(callsFor(mainId)).toBe(beforeReload + 1)

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(pathFor(mainId, openId))
  await expect(visitor.getByText('Tabla provisoria.')).toBeVisible()

  for (const viewport of VIEWPORTS) {
    await visitor.setViewportSize(viewport)
    await assertNoHorizontalOverflow(visitor)
    await shot(visitor, `${viewport.name}-light-provisional`)
    await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
    await assertNoHorizontalOverflow(visitor)
    await shot(visitor, `${viewport.name}-dark-provisional`)
    await visitor.getByRole('button', { name: 'Activar modo claro', exact: true }).click()
  }

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(pathFor(doublesId, doublesGroupId))
  await expect(table().getByText('Valentina Fernández del Valle / Martina Alonso de los Ríos')).toBeVisible()
  await expect(table().getByText('Sofía Benítez / Lucía Castro')).toBeVisible()
  await expectRows(doubles)
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-doubles')
  await visitor.getByRole('button', { name: 'Activar modo oscuro', exact: true }).click()
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-dark-doubles')
  await visitor.getByRole('button', { name: 'Activar modo claro', exact: true }).click()
  await visitor.setViewportSize({ width: 1366, height: 768 })
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '1366x768-light-doubles')

  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.goto(pathFor(crossingId, crossingGroupId))
  await expect(visitor.getByText('Hay un desempate pendiente.')).toBeVisible()
  await expect(visitor.getByText('Clasificación definida.')).toHaveCount(0)
  await expect(table().getByText('Desempate pendiente')).toHaveCount(3)
  await expectRows(crossing)
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-tiebreak')

  await visitor.goto(pathFor(insideId, insideGroupId))
  await expect(visitor.getByText('Clasificación definida.')).toBeVisible()
  await expect(visitor.getByText('Hay un desempate pendiente.')).toBeVisible()
  await expect(table().getByText('Clasificado', { exact: true })).toHaveCount(3)
  await expectRows(inside)
  await shot(visitor, '390x844-light-inside-tie')

  await visitor.goto(pathFor(outsideId, outsideGroupId))
  await expect(visitor.getByText('Clasificación definida.')).toBeVisible()
  await expect(visitor.getByText('Hay un desempate pendiente.')).toBeVisible()
  await expect(table().getByText('Clasificado', { exact: true })).toHaveCount(1)
  await expect(table().getByText('No clasificado', { exact: true })).toHaveCount(3)
  await expectRows(outside)
  await shot(visitor, '390x844-light-outside-tie')

  await visitor.goto(pathFor(mainId, openId))
  await visitor.route(GROUPS_ROUTE, async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    const group = json.data.find((item) => item.id === openId)
    const [first, second] = group.participants

    group.standings = {
      provisional: false,
      pending_tiebreak: false,
      qualified_per_group: 2,
      rows: [
        {
          entry_id: first.entry_id,
          position: null,
          played: 0,
          won: 0,
          lost: 0,
          eligible_for_qualification: true,
          qualification: 'pending',
        },
        {
          entry_id: 999999,
          position: 'x',
          played: null,
          won: null,
          lost: null,
          eligible_for_qualification: false,
          qualification: 'ineligible',
        },
        {
          entry_id: second.entry_id,
          position: 1,
          played: 2,
          won: 2,
          lost: 0,
          eligible_for_qualification: true,
          qualification: 'mystery',
        },
      ],
    }

    await route.fulfill({
      status: response.status(),
      contentType: 'application/json',
      body: JSON.stringify(json),
    })
  })
  await visitor.reload()
  await expect(visitor.getByText('La clasificación todavía no está definida.')).toBeVisible()
  await expect(visitor.getByRole('list', { name: 'Participantes' }).getByText('Ana Fernández')).toBeVisible()
  await expect(visitor.getByText('Clasificación definida.')).toHaveCount(0)
  await expect(table().getByRole('rowheader', { name: '—', exact: true })).toHaveCount(2)
  await expect(table().getByText('No elegible')).toBeVisible()
  await expect(table().getByText('Por definir')).toBeVisible()
  await expect(table().getByText('Clasificado', { exact: true })).toHaveCount(0)
  await expect(table().locator('tbody tr', { hasText: 'Por definir' }).getByRole('cell').nth(1)).toHaveText('0')
  await assertNoHorizontalOverflow(visitor)
  await shot(visitor, '390x844-light-mock-contract')

  await visitor.unroute(GROUPS_ROUTE)
  await visitor.route(GROUPS_ROUTE, async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    const group = json.data.find((item) => item.id === singleId)

    group.standings.rows = []
    await route.fulfill({
      status: response.status(),
      contentType: 'application/json',
      body: JSON.stringify(json),
    })
  })
  await visitor.goto(pathFor(mainId, singleId))
  await expect(visitor.getByText('Todavía no hay posiciones para consultar.')).toBeVisible()
  await expect(visitor.getByText('Clasificación definida.')).toHaveCount(0)
  await expect(visitor.getByText('Nora Sola')).toBeVisible()
  await expect(table()).toHaveCount(0)
  await shot(visitor, '390x844-light-mock-empty-rows')

  await publishReview(REVIEW_DIR)
  await anonymous.close()
})
