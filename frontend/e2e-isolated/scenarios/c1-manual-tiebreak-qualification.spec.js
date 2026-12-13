import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { readCompetitionIsolationState } from '../support/competitionIsolationState.js'
import { DEMO_NAMES } from '../support/demoCatalog.js'
import { expect, test } from '../support/fixture.js'
import { originLabel } from '../support/groupRanking.js'
import {
  backToCompetition,
  loginAsOrganizer,
  openCompetitionByName,
  openTournamentByName,
} from '../support/navigation.js'
import { closeRecordedGroupResult, saveStraightSets } from '../support/resultsUi.js'
import { createPhaseTimer } from '../support/timing.js'
import { generateBracket, openBracketGeneration } from '../support/tournamentFlow.js'
import {
  bracketArticle,
  expectOrigins,
  expectStanding,
  matchupLabel,
  openSection,
  resultDialog,
  summaryValue,
} from '../support/ui.js'

const TOURNAMENT = DEMO_NAMES.activeTournament
const COMPETITION = DEMO_NAMES.groupsInProgressCompetition
const GROUP_A = DEMO_NAMES.groupA
const GROUP_B = 'Grupo B'
const QUALIFIED_PER_GROUP = 2

const GROUP_A_PLAYERS = ['Carlos Perez', 'Pedro Ruiz', 'Luis Lopez', 'Diego Silva']
const GROUP_B_PLAYERS = ['Juan Gomez', 'Marcos Diaz', 'Martin Castro', 'Nicolas Torres']

const SEED_BY_NAME = {
  'Carlos Perez': 1,
  'Juan Gomez': 2,
  'Pedro Ruiz': 3,
  'Marcos Diaz': 4,
  'Luis Lopez': 5,
  'Martin Castro': 6,
  'Diego Silva': 7,
  'Nicolas Torres': 8,
}

const GROUP_B_RESULTS = [
  { players: ['Juan Gomez', 'Marcos Diaz'], winner: 'Juan Gomez' },
  { players: ['Juan Gomez', 'Martin Castro'], winner: 'Martin Castro' },
  { players: ['Juan Gomez', 'Nicolas Torres'], winner: 'Juan Gomez' },
  { players: ['Marcos Diaz', 'Martin Castro'], winner: 'Marcos Diaz' },
  { players: ['Marcos Diaz', 'Nicolas Torres'], winner: 'Marcos Diaz' },
  { players: ['Martin Castro', 'Nicolas Torres'], winner: 'Martin Castro' },
]

function compareNames(left, right) {
  return left.localeCompare(right, 'es', { sensitivity: 'base' })
}

function samePair(left, right, pair) {
  return (left === pair[0] && right === pair[1]) || (left === pair[1] && right === pair[0])
}

function betterSeed(left, right) {
  const leftSeed = SEED_BY_NAME[left]
  const rightSeed = SEED_BY_NAME[right]

  if (leftSeed == null || rightSeed == null || leftSeed === rightSeed) {
    throw new Error(`No hay seed demo para ${left ?? '-'} vs ${right ?? '-'}.`)
  }

  return leftSeed < rightSeed ? left : right
}

function groupGames(state, groupName) {
  return state.games.filter((game) => game.stage === 'group' && game.group_name === groupName)
}

function sportingGames(games) {
  return [...games]
    .map((game) => ({
      group_round: game.group_round,
      group_match: game.group_match,
      entry1: game.entry1,
      entry2: game.entry2,
      winner: game.winner,
      status: game.status,
      sets: game.sets,
    }))
    .sort(
      (left, right) =>
        Number(left.group_round) - Number(right.group_round) ||
        Number(left.group_match) - Number(right.group_match) ||
        String(left.entry1).localeCompare(String(right.entry1), 'es'),
    )
}

function recordsFromGames(games, names) {
  const records = Object.fromEntries(names.map((name) => [name, { won: 0, lost: 0, played: 0 }]))

  for (const game of games) {
    if (game.status !== 'finished' || !game.winner) {
      continue
    }

    const loser = game.winner === game.entry1 ? game.entry2 : game.entry1

    if (!records[game.winner] || !records[loser]) {
      throw new Error(`El partido ${game.entry1} vs ${game.entry2} no pertenece al grupo.`)
    }

    records[game.winner].won += 1
    records[game.winner].played += 1
    records[loser].lost += 1
    records[loser].played += 1
  }

  return records
}

function setsOf(game, name) {
  const asEntry1 = game.entry1 === name
  let won = 0
  let lost = 0
  let pointsFor = 0
  let pointsAgainst = 0

  for (const set of game.sets ?? []) {
    const own = asEntry1 ? set.player1_score : set.player2_score
    const other = asEntry1 ? set.player2_score : set.player1_score
    pointsFor += own
    pointsAgainst += other

    if (own > other) {
      won += 1
    } else {
      lost += 1
    }
  }

  return { won, lost, pointsFor, pointsAgainst }
}

function miniStats(games, names) {
  const stats = Object.fromEntries(
    names.map((name) => [name, { miniWon: 0, setDiff: 0, pointDiff: 0 }]),
  )

  for (const game of games) {
    if (game.status !== 'finished' || !names.includes(game.entry1) || !names.includes(game.entry2)) {
      continue
    }

    if (game.winner && stats[game.winner]) {
      stats[game.winner].miniWon += 1
    }

    for (const name of [game.entry1, game.entry2]) {
      const sets = setsOf(game, name)
      stats[name].setDiff += sets.won - sets.lost
      stats[name].pointDiff += sets.pointsFor - sets.pointsAgainst
    }
  }

  return stats
}

function stillTied(stats, names, key) {
  return names.every((name) => stats[name][key] === stats[names[0]][key])
}

function rankByWins(games, names) {
  const records = recordsFromGames(games, names)

  return [...names]
    .sort((left, right) => records[right].won - records[left].won || compareNames(left, right))
    .map((name, index) => ({
      name,
      position: index + 1,
      won: records[name].won,
      lost: records[name].lost,
    }))
}

function expectedGroupBStandings(games) {
  const records = recordsFromGames(games, GROUP_B_PLAYERS)
  const byWins = new Map()

  for (const name of GROUP_B_PLAYERS) {
    const wins = records[name].won
    byWins.set(wins, [...(byWins.get(wins) ?? []), name])
  }

  const ordered = []
  const tied = []

  for (const wins of [...byWins.keys()].sort((left, right) => right - left)) {
    const group = byWins.get(wins)

    if (group.length === 1) {
      ordered.push(group[0])
      continue
    }

    const stats = miniStats(games, group)
    const unresolved =
      stillTied(stats, group, 'miniWon') &&
      stillTied(stats, group, 'setDiff') &&
      stillTied(stats, group, 'pointDiff')

    if (!unresolved) {
      throw new Error('El Grupo B del seed no dejó un empate manual pendiente.')
    }

    const named = [...group].sort(compareNames)
    tied.push(...named)
    ordered.push(...named)
  }

  return {
    records,
    tied,
    order: ordered.map((name, index) => ({
      name,
      position: index + 1,
      won: records[name].won,
      lost: records[name].lost,
    })),
  }
}

function requestedTiebreakOrder(tied) {
  return [...tied].reverse()
}

function classifiedFromOrder(order, cutoff = QUALIFIED_PER_GROUP) {
  return order.slice(0, cutoff)
}

function sameNames(left, right) {
  return [...left].sort(compareNames).join('|') === [...right].sort(compareNames).join('|')
}

function groupRow(page, name) {
  return page.getByRole('row').filter({ hasText: name })
}

function tiebreakPanel(page) {
  return page
    .locator('div')
    .filter({ hasText: 'Empate pendiente entre:' })
    .filter({ has: page.getByRole('button', { name: 'Guardar desempate' }) })
    .last()
}

async function readStandings(page) {
  const rows = page.locator('table tbody tr')
  const count = await rows.count()
  const standings = []

  for (let index = 0; index < count; index += 1) {
    const cells = rows.nth(index).getByRole('cell')
    const name = (await cells.nth(1).innerText()).trim().split('\n')[0].trim()
    standings.push({
      name,
      position: Number.parseInt((await cells.nth(0).innerText()).trim(), 10),
      won: Number((await cells.nth(3).innerText()).trim()),
      lost: Number((await cells.nth(4).innerText()).trim()),
      status: (await cells.nth(5).innerText()).trim(),
    })
  }

  return standings
}

function tiebreakItems(page) {
  return page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Subir' }) })
}

async function readPanelOrder(page) {
  const items = tiebreakItems(page)
  const count = await items.count()
  const names = []

  for (let index = 0; index < count; index += 1) {
    const text = (await items.nth(index).locator('span').first().innerText()).trim()
    names.push(text.replace(/^\d+\.\s*/, ''))
  }

  return names
}

async function setTiebreakOrder(page, requested) {
  for (let target = 0; target < requested.length; target += 1) {
    const current = await readPanelOrder(page)
    const from = current.indexOf(requested[target])

    if (from < 0) {
      throw new Error(`${requested[target]} no está en el empate pendiente.`)
    }

    for (let index = from; index > target; index -= 1) {
      await tiebreakItems(page).nth(index).getByRole('button', { name: 'Subir' }).click()
    }
  }

  expect(await readPanelOrder(page)).toEqual(requested)
}

async function openAllRounds(page) {
  const summaries = page.locator('details summary')
  const count = await summaries.count()

  for (let index = 0; index < count; index += 1) {
    const details = summaries.nth(index).locator('xpath=ancestor::details[1]')

    if ((await details.getAttribute('open')) === null) {
      await summaries.nth(index).click()
    }
  }
}

async function visiblePendingResult(page) {
  const buttons = page.getByRole('button', { name: 'Cargar resultado' })
  const count = await buttons.count()

  for (let index = 0; index < count; index += 1) {
    if (await buttons.nth(index).isVisible()) {
      return buttons.nth(index)
    }
  }

  return null
}

async function playPendingGroupA(page) {
  await expect(page.getByText('Partidos', { exact: true })).toBeVisible()
  await expect(page.locator('details summary').first()).toBeVisible()
  await openAllRounds(page)
  const played = []

  for (let step = 0; step < 6; step += 1) {
    await openAllRounds(page)
    const pending = await visiblePendingResult(page)

    if (!pending) {
      break
    }

    await pending.click()
    const dialog = resultDialog(page)
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()

    const label = await matchupLabel(dialog)
    const [left, right] = label.split(' vs ').map((name) => name.trim())
    const winner = betterSeed(left, right)
    await saveStraightSets(dialog, winner)
    played.push({ left, right, winner, label })

    const card = page.locator('li').filter({ hasText: left }).filter({ hasText: right })
    await expect(card.getByText('Finalizado', { exact: true })).toBeVisible()
    await expect(card).toContainText(`Ganador: ${winner}`)

    if (await dialog.isVisible()) {
      await closeRecordedGroupResult(dialog)
    }
  }

  await expect(page.getByRole('button', { name: 'Cargar resultado' })).toHaveCount(0)
  await expect(page.getByText(/Todos los partidos finalizados/)).toBeVisible()
  await expect(page.getByText('6 partidos · 6 finalizados', { exact: true })).toBeVisible()
  return played
}

async function expectGroupBResults(games) {
  expect(games).toHaveLength(GROUP_B_RESULTS.length)

  for (const expected of GROUP_B_RESULTS) {
    const game = games.find((item) => samePair(item.entry1, item.entry2, expected.players))

    if (!game) {
      throw new Error(`Falta el partido ${expected.players.join(' vs ')} del Grupo B.`)
    }

    expect(game.status).toBe('finished')
    expect(game.winner).toBe(expected.winner)
    expect(game.sets).toHaveLength(2)

    for (const set of game.sets) {
      const winnerScore = game.winner === game.entry1 ? set.player1_score : set.player2_score
      const loserScore = game.winner === game.entry1 ? set.player2_score : set.player1_score
      expect(winnerScore).toBe(11)
      expect(loserScore).toBe(9)
    }
  }
}

test('C1: desempate manual y clasificación a la llave', async ({ page, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const { phase, finish } = createPhaseTimer('C1')
  let initial = null
  let requested = []
  let groupBBefore = null
  let groupARanking = []
  let plan = null

  await phase('sesión', async () => {
    const profile = await loginAsOrganizer(page)
    expect(profile?.capabilities?.table_allocation_enabled).toBe(false)
  })

  await phase('apertura', async () => {
    await openTournamentByName(page, TOURNAMENT)
    await expect(page.getByRole('row').filter({ hasText: COMPETITION })).toHaveCount(1)
    await openCompetitionByName(page, COMPETITION)
    await expect(page.getByRole('heading', { name: COMPETITION, exact: true })).toBeVisible()
    await openSection(page, /Fase de grupos/)
    await expect(groupRow(page, GROUP_A)).toHaveCount(1)
    await expect(groupRow(page, GROUP_B)).toHaveCount(1)
    await expect(groupRow(page, GROUP_B)).toContainText('Empate manual pendiente')
    await expect(page.getByText('Lista para generar llave', { exact: true })).toHaveCount(0)
  })

  await phase('posiciones iniciales', async () => {
    const state = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    expect(state.competition.qualified_per_group).toBe(QUALIFIED_PER_GROUP)
    expect(state.groups.find((group) => group.name === GROUP_B)?.entries.map((entry) => entry.display_name).sort(compareNames)).toEqual(
      [...GROUP_B_PLAYERS].sort(compareNames),
    )

    const games = groupGames(state, GROUP_B)
    await expectGroupBResults(games)
    expect(games.every((game) => game.status === 'finished')).toBe(true)
    groupBBefore = sportingGames(games)

    initial = expectedGroupBStandings(games)
    expect(initial.tied).toHaveLength(3)
    expect(initial.tied).toEqual(['Juan Gomez', 'Marcos Diaz', 'Martin Castro'])

    const tiedPositions = initial.order.filter((row) => initial.tied.includes(row.name)).map((row) => row.position)
    expect(Math.min(...tiedPositions)).toBeLessThanOrEqual(QUALIFIED_PER_GROUP)
    expect(Math.max(...tiedPositions)).toBeGreaterThan(QUALIFIED_PER_GROUP)

    requested = requestedTiebreakOrder(initial.tied)
    expect(sameNames(classifiedFromOrder(initial.order.map((row) => row.name)), classifiedFromOrder(requested))).toBe(
      false,
    )

    await groupRow(page, GROUP_B).getByRole('link', { name: 'Resolver empate' }).click()
    await expect(page.getByRole('heading', { name: new RegExp(`${GROUP_B}.*Posiciones|Posiciones.*${GROUP_B}`) })).toBeVisible()
    await expect(page.getByText('Empate no resuelto automáticamente.')).toBeVisible()
    await expect(page.getByText(`clasifican ${QUALIFIED_PER_GROUP}`)).toBeVisible()
    await expect(page.getByText(`Empate pendiente entre: ${initial.tied.join(', ')}`)).toBeVisible()

    const displayed = await readStandings(page)
    expect(displayed.map((row) => row.name)).toEqual(initial.order.map((row) => row.name))

    for (const row of initial.order) {
      const pending = initial.tied.includes(row.name)
      await expectStanding(page, row.name, {
        position: row.position,
        won: row.won,
        lost: row.lost,
        status: pending ? 'Desempate' : 'Eliminado',
      })
    }

    expect(await readPanelOrder(page)).toEqual(initial.tied)
  })

  await phase('desempate', async () => {
    const panel = tiebreakPanel(page)
    await setTiebreakOrder(page, requested)
    await panel.getByLabel('Motivo').selectOption({ label: 'Decisión organizativa' })
    await panel.getByLabel('Notas (opcional)').fill('Orden definido para el corte de clasificación')
    await panel.getByRole('button', { name: 'Guardar desempate' }).click()
    await expect(page.getByText('Desempate manual guardado correctamente.')).toBeVisible()
    await expect(page.getByText('Empate no resuelto automáticamente.')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Guardar desempate' })).toHaveCount(0)
    await expect(page.getByText('Desempate', { exact: true })).toHaveCount(0)

    const expected = [
      { name: requested[0], position: 1, status: 'Clasifica' },
      { name: requested[1], position: 2, status: 'Clasifica' },
      { name: requested[2], position: 3, status: 'Eliminado' },
      {
        name: initial.order.find((row) => !initial.tied.includes(row.name)).name,
        position: 4,
        status: 'Eliminado',
      },
    ]

    expect(expected.filter((row) => row.status === 'Clasifica').map((row) => row.name)).toEqual(
      classifiedFromOrder(requested),
    )
    expect(
      sameNames(
        expected.filter((row) => row.status === 'Clasifica').map((row) => row.name),
        classifiedFromOrder(initial.order.map((row) => row.name)),
      ),
    ).toBe(false)

    for (const row of expected) {
      const record = initial.records[row.name]
      await expectStanding(page, row.name, {
        position: row.position,
        won: record.won,
        lost: record.lost,
        status: row.status,
      })
    }

    for (const name of requested) {
      await expect(page.getByRole('row').filter({ hasText: name })).toContainText('Desempate manual')
    }

    const displayed = await readStandings(page)
    expect(displayed.map((row) => row.name)).toEqual(expected.map((row) => row.name))

    const afterSave = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    expect(sportingGames(groupGames(afterSave, GROUP_B))).toEqual(groupBBefore)
  })

  await phase('persistencia', async () => {
    await page.reload()
    await expect(page.getByRole('heading', { name: new RegExp(GROUP_B) })).toBeVisible()
    await expect(page.getByText('Empate no resuelto automáticamente.')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Guardar desempate' })).toHaveCount(0)

    const expectedNames = [
      requested[0],
      requested[1],
      requested[2],
      initial.order.find((row) => !initial.tied.includes(row.name)).name,
    ]
    const displayed = await readStandings(page)
    expect(displayed.map((row) => row.name)).toEqual(expectedNames)

    await expectStanding(page, requested[0], {
      position: 1,
      won: initial.records[requested[0]].won,
      lost: initial.records[requested[0]].lost,
      status: 'Clasifica',
    })
    await expectStanding(page, requested[1], {
      position: 2,
      won: initial.records[requested[1]].won,
      lost: initial.records[requested[1]].lost,
      status: 'Clasifica',
    })
    await expectStanding(page, requested[2], {
      position: 3,
      won: initial.records[requested[2]].won,
      lost: initial.records[requested[2]].lost,
      status: 'Eliminado',
    })
    await expectStanding(page, expectedNames[3], {
      position: 4,
      won: initial.records[expectedNames[3]].won,
      lost: initial.records[expectedNames[3]].lost,
      status: 'Eliminado',
    })

    const afterReload = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    expect(sportingGames(groupGames(afterReload, GROUP_B))).toEqual(groupBBefore)
  })

  await phase('grupo A', async () => {
    await backToCompetition(page, COMPETITION)
    await openSection(page, /Fase de grupos/)
    await expect(groupRow(page, GROUP_B)).toContainText('Desempate manual aplicado')
    await expect(groupRow(page, GROUP_A)).toContainText(/pendiente/)

    const before = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    const pendingA = groupGames(before, GROUP_A).filter((game) => game.status === 'pending')
    expect(pendingA.length).toBeGreaterThan(0)
    expect(groupGames(before, GROUP_A).some((game) => game.status === 'finished')).toBe(true)

    await groupRow(page, GROUP_A).getByRole('link', { name: 'Ver partidos' }).click()
    await expect(page.getByRole('heading', { name: new RegExp(GROUP_A) })).toBeVisible()
    const played = await playPendingGroupA(page)
    expect(played).toHaveLength(pendingA.length)

    const after = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    expect(sportingGames(groupGames(after, GROUP_B))).toEqual(groupBBefore)
    expect(groupGames(after, GROUP_A).every((game) => game.status === 'finished')).toBe(true)

    groupARanking = rankByWins(groupGames(after, GROUP_A), GROUP_A_PLAYERS)
    const wins = groupARanking.map((row) => row.won)
    expect(new Set(wins).size).toBe(wins.length)
    expect(groupARanking.map((row) => row.name)).toEqual(['Carlos Perez', 'Pedro Ruiz', 'Luis Lopez', 'Diego Silva'])

    await page.getByRole('link', { name: 'Ver posiciones' }).click()
    await expect(page.getByRole('heading', { name: new RegExp(GROUP_A) })).toBeVisible()
    await expect(page.getByText('Desempate')).toHaveCount(0)

    for (const row of groupARanking) {
      await expectStanding(page, row.name, {
        position: row.position,
        won: row.won,
        lost: row.lost,
        status: row.position <= QUALIFIED_PER_GROUP ? 'Clasifica' : 'Eliminado',
      })
    }

    const groupAFirst = groupARanking[0].name
    const groupASecond = groupARanking[1].name
    const groupBFirst = requested[0]
    const groupBSecond = requested[1]

    plan = {
      qualified: [groupAFirst, groupASecond, groupBFirst, groupBSecond],
      eliminated: [
        ...groupARanking.slice(QUALIFIED_PER_GROUP).map((row) => row.name),
        requested[2],
        initial.order.find((row) => !initial.tied.includes(row.name)).name,
      ],
      origins: [
        {
          left: groupAFirst,
          right: groupBSecond,
          labels: {
            [groupAFirst]: originLabel(1, GROUP_A),
            [groupBSecond]: originLabel(2, GROUP_B),
          },
        },
        {
          left: groupBFirst,
          right: groupASecond,
          labels: {
            [groupBFirst]: originLabel(1, GROUP_B),
            [groupASecond]: originLabel(2, GROUP_A),
          },
        },
      ],
      persistedOrigins: [
        { display_name: groupAFirst, group_name: GROUP_A, group_position: 1 },
        { display_name: groupASecond, group_name: GROUP_A, group_position: 2 },
        { display_name: groupBFirst, group_name: GROUP_B, group_position: 1 },
        { display_name: groupBSecond, group_name: GROUP_B, group_position: 2 },
      ].sort((left, right) => left.display_name.localeCompare(right.display_name, 'es')),
    }
  })

  await phase('llave', async () => {
    await backToCompetition(page, COMPETITION)
    await expect(page.getByText('Lista para generar llave', { exact: true })).toBeVisible()
    await openBracketGeneration(page, COMPETITION)
    await generateBracket(page)
    await expect(summaryValue(page, 'Tamaño')).toHaveText('4')
    await expect(summaryValue(page, 'Pases directos')).toHaveText('0')
    await expect(page.getByRole('heading', { name: 'Semifinal', exact: true }).first()).toBeVisible()

    for (const match of plan.origins) {
      const article = bracketArticle(page, match.left, match.right)
      await expect(article).toHaveCount(1)
      await expect(article).toContainText(match.left)
      await expect(article).toContainText(match.right)
      await expectOrigins(article, match.labels)
    }

    for (const name of plan.qualified) {
      await expect(page.getByText(name, { exact: true }).first()).toBeVisible()
    }

    for (const name of plan.eliminated) {
      await expect(page.getByText(name, { exact: true })).toHaveCount(0)
    }

    const afterBracket = await readCompetitionIsolationState(TOURNAMENT, COMPETITION)
    expect(sportingGames(groupGames(afterBracket, GROUP_B))).toEqual(groupBBefore)
    expect(afterBracket.origins).toEqual(plan.persistedOrigins)
    expect(afterBracket.origins.map((origin) => origin.display_name).sort(compareNames)).toEqual(
      [...plan.qualified].sort(compareNames),
    )

    for (const name of plan.eliminated) {
      expect(afterBracket.origins.some((origin) => origin.display_name === name)).toBe(false)
    }
  })

  await finish()

  expect(allocation.hits, 'sin peticiones al motor de mesas').toEqual([])
  diagnostics.expectClean()
})
