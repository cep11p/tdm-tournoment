import { defaultPublicRound, roundQueryValue, visibleParticipantName } from './publicCompetitionDisplay.js'
import { layoutPublicBracket } from './publicBracketTree.js'

export const PUBLIC_BRACKET_UNAVAILABLE = 'La llave eliminatoria todavía no está disponible.'

function positiveInteger(value) {
  const number = Number(value)

  return Number.isInteger(number) && number > 0 ? number : null
}

function catalog(participants) {
  const index = new Map()

  for (const participant of Array.isArray(participants) ? participants : []) {
    const key = positiveInteger(participant?.entry_id)

    if (key) {
      index.set(key, participant)
    }
  }

  return index
}

function originLabel(origin) {
  if (!origin || typeof origin !== 'object' || Array.isArray(origin)) {
    return ''
  }

  const position = positiveInteger(origin.position)
  const group = typeof origin.group_name === 'string' ? origin.group_name.trim() : ''

  if (!position || !group) {
    return ''
  }

  return `${position}.º · ${group}`
}

const COMPACT_ROUND_LABELS = {
  '16avos de final': 'Dieciseisavos',
  '8vos de final': 'Octavos',
  'Cuartos de final': 'Cuartos',
  'Semifinal': 'Semis',
  'Final': 'Final',
  'Ronda clasificatoria': 'Clasificatoria',
}

function compactRoundLabel(label) {
  return COMPACT_ROUND_LABELS[label] ?? label
}

function sourcePresentation(side, rounds) {
  if (side?.source_role !== 'winner' && side?.source_role !== 'loser') {
    return null
  }

  const slot = /^main:([1-9]\d*):([1-9]\d*)$/.exec(String(side?.source_slot ?? ''))

  if (!slot) {
    return null
  }

  const round = (Array.isArray(rounds) ? rounds : []).find((item) => roundQueryValue(item?.number) === slot[1])
  const label = typeof round?.label === 'string' ? round.label.trim() : ''

  if (!label) {
    return null
  }

  const lower = (text) => text.charAt(0).toLocaleLowerCase('es') + text.slice(1)
  const embedded = lower(label)
  const who = side.source_role === 'winner' ? 'Ganador' : 'Perdedor'

  return {
    name: `${who} de ${embedded}`,
    reference: `Partido ${slot[2]}`,
    short: `${who} de ${lower(label.endsWith(' de final') ? label.slice(0, -9) : compactRoundLabel(label))} · P${slot[2]}`,
    full: `${who} de ${embedded}, partido ${slot[2]}`,
  }
}

function countLabel(value) {
  return value === 1 ? '1 set' : `${value} sets`
}

function rulesLabel(bestOf, setsToWin) {
  if (!bestOf && !setsToWin) {
    return ''
  }

  const standard = bestOf && setsToWin && bestOf % 2 === 1 && setsToWin === Math.floor(bestOf / 2) + 1

  if (standard) {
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

function phrase(count, one, many) {
  return `${count} ${count === 1 ? one : many}`
}

function effectiveSnapshot(match) {
  const rules = match?.rules

  if (!rules || rules.source !== 'effective') {
    return null
  }

  const bestOf = positiveInteger(rules.best_of)
  const setsToWin = positiveInteger(rules.sets_to_win)

  if (!bestOf || !setsToWin) {
    return null
  }

  return { bestOf, setsToWin }
}

function sharedRulesLabel(matches) {
  if (matches.length === 0) {
    return ''
  }

  const snapshots = matches.map(effectiveSnapshot)

  if (snapshots.some((item) => item == null)) {
    return ''
  }

  const first = snapshots[0]
  const same = snapshots.every((item) => item.bestOf === first.bestOf && item.setsToWin === first.setsToWin)

  return same ? rulesLabel(first.bestOf, first.setsToWin) : ''
}

function roundMeta(matches, sharedRules) {
  let real = 0
  let projected = 0
  let byes = 0
  let finished = 0

  for (const match of matches) {
    if (match?.is_bye === true) {
      byes += 1
      continue
    }

    if (match?.persistence === 'projected') {
      projected += 1
      continue
    }

    real += 1

    if (match?.status?.code === 'finished') {
      finished += 1
    }
  }

  const parts = []

  if (real > 0) {
    parts.push(phrase(real, 'partido', 'partidos'))
  }

  if (byes > 0) {
    parts.push(phrase(byes, 'pase directo', 'pases directos'))
  }

  if (projected > 0) {
    parts.push(phrase(projected, 'cruce por definir', 'cruces por definir'))
  }

  if (real > 0 && finished > 0 && finished < real) {
    parts.push(phrase(finished, 'finalizado', 'finalizados'))
  }

  if (sharedRules) {
    parts.push(sharedRules)
  }

  return parts.join(' · ')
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

function presentSide(side, match, participants, rounds) {
  const kind = side?.kind
  const entryId = positiveInteger(side?.entry_id)
  const participant = entryId ? participants.get(entryId) : null
  let name = 'Por definir'
  let origin = ''

  let reference = ''

  if (kind === 'bye') {
    name = 'Pase directo'
  } else if (kind === 'confirmed' || kind === 'projected') {
    name = participant ? visibleParticipantName(participant.display_name) : '—'
    origin = participant ? originLabel(participant.origin) : ''
  } else if (kind === 'unknown') {
    const source = sourcePresentation(side, rounds)

    name = source?.name || 'Por definir'
    reference = source?.reference || ''
  }

  const winner = positiveInteger(match?.winner_entry_id)
  const won = match?.persistence === 'persisted'
    && kind !== 'bye'
    && winner != null
    && entryId != null
    && entryId === winner

  return {
    name,
    origin,
    reference,
    won,
    bye: kind === 'bye',
  }
}

function presentMatch(match, participants, rounds, sharedRules, advances) {
  const bye = match?.is_bye === true
  const projected = match?.persistence === 'projected'
  const sets = bye || projected ? { hasSets: false, entry1: 0, entry2: 0, points: [] } : presentSets(match?.sets)
  const statusCode = projected || typeof match?.status?.code !== 'string' ? '' : match.status.code
  const statusLabel = projected || typeof match?.status?.label !== 'string' ? '' : match.status.label.trim()
  const rules = bye || projected ? null : match?.rules

  return {
    key: String(match?.slot ?? ''),
    matchLabel: positiveInteger(match?.match_number) ? `Partido ${match.match_number}` : '',
    projected,
    bye,
    marker: projected ? 'Por definir' : '',
    tone: projected ? 'dashed' : 'solid',
    statusCode,
    statusLabel,
    showScore: sets.hasSets,
    points: sets.points,
    emptySetsLabel: statusCode === 'finished' && !bye && !sets.hasSets ? 'Sin sets registrados' : '',
    note: bye && advances ? 'Avanza a la siguiente ronda' : '',
    rulesLabel: sharedRules ? '' : rulesLabel(positiveInteger(rules?.best_of), positiveInteger(rules?.sets_to_win)),
    sides: ['entry1', 'entry2'].map((key, index) => ({
      ...presentSide(match?.sides?.[key], match, participants, rounds),
      setsLabel: sets.hasSets ? String(index === 0 ? sets.entry1 : sets.entry2) : '',
    })),
  }
}

function presentRound(matches, participants, rounds, advances) {
  const list = Array.isArray(matches) ? matches : []
  const real = list.filter((match) => match?.is_bye !== true && match?.persistence !== 'projected')
  const shared = sharedRulesLabel(real)

  return {
    meta: roundMeta(list, shared),
    matches: list.map((match) => presentMatch(match, participants, rounds, shared, advances)),
  }
}

export function presentPublicBracket(payload, roundNumber) {
  const rounds = Array.isArray(payload?.rounds) ? payload.rounds : []
  const wanted = roundQueryValue(roundNumber)
  const numbers = rounds.map((round) => roundQueryValue(round?.number)).filter(Boolean)
  const selectedNumber = numbers.includes(wanted) ? wanted : defaultPublicRound(rounds)
  const selected = rounds.find((round) => roundQueryValue(round?.number) === selectedNumber) ?? null
  const lastNumber = numbers.length > 0 ? numbers[numbers.length - 1] : ''
  const participants = catalog(payload?.participants)
  const roundView = presentRound(
    selected?.matches,
    participants,
    rounds,
    Boolean(selectedNumber) && selectedNumber !== lastNumber,
  )
  const third = selectedNumber && selectedNumber === lastNumber ? payload?.third_place?.match : null
  const thirdView = third ? presentRound([third], participants, rounds, false) : null

  return {
    rounds: rounds.map((round) => {
      const label = typeof round?.label === 'string' ? round.label.trim() : ''

      return {
        number: roundQueryValue(round?.number),
        label,
        compactLabel: compactRoundLabel(label),
        selected: roundQueryValue(round?.number) === selectedNumber,
      }
    }),
    showSelector: numbers.length > 1,
    roundLabel: typeof selected?.label === 'string' ? selected.label.trim() : '',
    roundMeta: roundView.meta,
    matches: roundView.matches,
    thirdPlace: thirdView ? thirdView.matches[0] : null,
    thirdMeta: thirdView ? thirdView.meta : '',
  }
}

function presentTreeMatch(match, participants, rounds, advances) {
  const game = presentMatch(match, participants, rounds, true, advances)
  const sides = game.sides.map((side, index) => {
    const source = side.reference ? sourcePresentation(match?.sides?.[index === 0 ? 'entry1' : 'entry2'], rounds) : null

    return {
      ...side,
      name: source ? source.short : side.name,
      fullName: source ? source.full : side.name,
      reference: '',
      won: side.won && !game.bye,
    }
  })
  let marker = ''

  if (game.bye) {
    marker = 'Pase directo'
  } else if (game.projected) {
    marker = 'Por definir'
  }

  return {
    ...game,
    marker,
    statusLabel: game.bye ? '' : game.statusLabel,
    sides: game.bye && sides.some((side) => !side.bye) ? sides.filter((side) => !side.bye) : sides,
    points: [],
    emptySetsLabel: '',
    rulesLabel: '',
  }
}

// Alto estimado en rem de una tarjeta compacta: borde y padding, encabezado,
// y por lado una o dos líneas de nombre (line-clamp-2) más la procedencia.
function cardHeight(game) {
  const limit = game.showScore ? 20 : 24
  const sides = game.sides.reduce(
    (total, side) => total + 0.125 + (side.name.length > limit ? 2 : 1) + (side.origin ? 1 : 0),
    0,
  )

  return 0.625 + 1 + sides + (game.note ? 1.125 : 0)
}

function slotHeight(columns) {
  let needed = 4.5

  columns.forEach((column, index) => {
    for (const item of column.matches) {
      needed = Math.max(needed, (cardHeight(item.game) + 1) / 2 ** index)
    }
  })

  return `${Math.ceil(needed * 4) / 4}rem`
}

export function presentPublicBracketTree(payload) {
  const rounds = Array.isArray(payload?.rounds) ? payload.rounds : []
  const participants = catalog(payload?.participants)
  const laid = layoutPublicBracket(rounds)
  const last = laid.at(-1)?.number ?? ''
  const columns = laid.map((column) => {
    const label = typeof column.label === 'string' ? column.label.trim() : ''

    return {
      number: column.number,
      label,
      compactLabel: compactRoundLabel(label),
      matches: column.matches.map((item) => ({
        linked: item.linked,
        pairStart: item.pairStart,
        game: presentTreeMatch(item.match, participants, rounds, column.number !== last),
      })),
    }
  })
  const third = payload?.third_place?.match ?? null

  return {
    columns,
    lastRound: last,
    slot: slotHeight(columns),
    thirdPlace: third ? presentTreeMatch(third, participants, rounds, false) : null,
  }
}
