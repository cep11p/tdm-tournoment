import { publicParticipantBadge, visibleParticipantName } from './publicCompetitionDisplay.js'

function positiveInteger(value) {
  const number = Number(value)

  return Number.isInteger(number) && number > 0 ? number : null
}

function entryKey(value) {
  return positiveInteger(value)
}

function participantIndex(participants) {
  const index = new Map()

  for (const participant of Array.isArray(participants) ? participants : []) {
    const key = entryKey(participant?.entry_id)

    if (key) {
      index.set(key, participant)
    }
  }

  return index
}

function sideOf(index, entryId) {
  const key = entryKey(entryId)
  const participant = key ? index.get(key) : null

  if (!participant) {
    return { key, name: '—', badge: null, known: false }
  }

  return {
    key,
    name: visibleParticipantName(participant.display_name),
    badge: publicParticipantBadge(participant.status),
    known: true,
  }
}

function roundKey(round) {
  const number = positiveInteger(round)

  if (number) {
    return `round:${number}`
  }

  if (round == null || round === '') {
    return 'round:none'
  }

  return `round:other:${String(round)}`
}

function roundLabel(round) {
  const number = positiveInteger(round)

  if (number) {
    return `Ronda ${number}`
  }

  return 'Sin ronda asignada'
}

function matchLabel(match) {
  const number = positiveInteger(match)

  return number ? `Partido ${number}` : ''
}

function countLabel(value) {
  return value === 1 ? '1 set' : `${value} sets`
}

function standardMatch(bestOf, setsToWin) {
  return bestOf % 2 === 1 && setsToWin === Math.floor(bestOf / 2) + 1
}

function rulesLabel(bestOf, setsToWin) {
  if (bestOf && setsToWin && standardMatch(bestOf, setsToWin)) {
    return `Mejor de ${countLabel(bestOf)}`
  }

  const parts = []

  if (bestOf) {
    parts.push(`Mejor de ${countLabel(bestOf)}`)
  }

  if (setsToWin) {
    parts.push(`Gana con ${countLabel(setsToWin)}`)
  }

  return parts.join(' · ')
}

function snapshot(game) {
  return {
    bestOf: positiveInteger(game?.best_of),
    setsToWin: positiveInteger(game?.sets_to_win),
  }
}

function sharedRulesLabel(games) {
  if (games.length === 0) {
    return ''
  }

  const first = snapshot(games[0])

  if (!first.bestOf || !first.setsToWin) {
    return ''
  }

  const same = games.every((game) => {
    const current = snapshot(game)

    return current.bestOf === first.bestOf && current.setsToWin === first.setsToWin
  })

  return same ? rulesLabel(first.bestOf, first.setsToWin) : ''
}

function presentSets(sets) {
  const list = Array.isArray(sets) ? sets : []
  let entry1 = 0
  let entry2 = 0
  const points = []

  for (const set of list) {
    const left = Number(set?.entry1_score)
    const right = Number(set?.entry2_score)
    const leftText = Number.isFinite(left) ? String(left) : '—'
    const rightText = Number.isFinite(right) ? String(right) : '—'

    points.push(`${leftText}-${rightText}`)

    if (!Number.isFinite(left) || !Number.isFinite(right) || left === right) {
      continue
    }

    if (left > right) {
      entry1 += 1
    } else {
      entry2 += 1
    }
  }

  return {
    hasSets: list.length > 0,
    entry1,
    entry2,
    points,
  }
}

function presentGame(game, participants, sharedRules, index) {
  const entry1 = sideOf(participants, game?.entry1_id)
  const entry2 = sideOf(participants, game?.entry2_id)
  const score = presentSets(game?.sets)
  const statusCode = typeof game?.status?.code === 'string' ? game.status.code : ''
  const statusLabel = typeof game?.status?.label === 'string' ? game.status.label.trim() : ''
  const winnerKey = entryKey(game?.winner_entry_id)
  const finished = statusCode === 'finished'
  const wonBy = (side) => finished && side.known && winnerKey != null && side.key === winnerKey
  const rules = snapshot(game)

  return {
    id: game?.id ?? `game-${index}`,
    matchLabel: matchLabel(game?.match),
    statusCode,
    statusLabel,
    showScore: score.hasSets,
    points: score.points,
    emptySetsLabel: finished && !score.hasSets ? 'Sin sets registrados' : '',
    rulesLabel: sharedRules ? '' : rulesLabel(rules.bestOf, rules.setsToWin),
    sides: [
      {
        name: entry1.name,
        badge: entry1.badge,
        won: wonBy(entry1),
        setsLabel: score.hasSets ? String(score.entry1) : '',
      },
      {
        name: entry2.name,
        badge: entry2.badge,
        won: wonBy(entry2),
        setsLabel: score.hasSets ? String(score.entry2) : '',
      },
    ],
  }
}

function roundsOf(games, participants, sharedRules) {
  const rounds = []

  for (const [index, game] of games.entries()) {
    const key = roundKey(game?.round)
    const last = rounds[rounds.length - 1]

    if (!last || last.roundKey !== key) {
      rounds.push({
        key: `${key}:${rounds.length}`,
        roundKey: key,
        label: roundLabel(game?.round),
        games: [],
      })
    }

    rounds[rounds.length - 1].games.push(presentGame(game, participants, sharedRules, index))
  }

  return rounds
}

export function presentPublicGroupGames(group) {
  const games = Array.isArray(group?.games) ? group.games : []
  const sharedRules = sharedRulesLabel(games)

  return {
    isEmpty: games.length === 0,
    sharedRules,
    rounds: roundsOf(games, participantIndex(group?.participants), sharedRules),
  }
}
