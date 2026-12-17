import { defaultPublicRound, roundQueryValue, visibleParticipantName } from './publicCompetitionDisplay.js'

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

function sourceLabel(side, rounds) {
  if (side?.source_role !== 'winner' && side?.source_role !== 'loser') {
    return ''
  }

  const slot = /^main:([1-9]\d*):([1-9]\d*)$/.exec(String(side?.source_slot ?? ''))

  if (!slot) {
    return ''
  }

  const round = (Array.isArray(rounds) ? rounds : []).find((item) => roundQueryValue(item?.number) === slot[1])
  const label = typeof round?.label === 'string' ? round.label.trim() : ''

  if (!label) {
    return ''
  }

  const embedded = label.charAt(0).toLocaleLowerCase('es') + label.slice(1)
  const who = side.source_role === 'winner' ? 'Ganador' : 'Perdedor'

  return `${who} de ${embedded} · Partido ${slot[2]}`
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

  if (kind === 'bye') {
    name = 'Pase directo'
  } else if (kind === 'confirmed' || kind === 'projected') {
    name = participant ? visibleParticipantName(participant.display_name) : '—'
    origin = participant ? originLabel(participant.origin) : ''
  } else if (kind === 'unknown') {
    name = sourceLabel(side, rounds) || 'Por definir'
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
    won,
    bye: kind === 'bye',
  }
}

function presentMatch(match, participants, rounds) {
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
    statusCode,
    statusLabel,
    showScore: sets.hasSets,
    points: sets.points,
    emptySetsLabel: statusCode === 'finished' && !bye && !sets.hasSets ? 'Sin sets registrados' : '',
    rulesLabel: rulesLabel(positiveInteger(rules?.best_of), positiveInteger(rules?.sets_to_win)),
    sides: ['entry1', 'entry2'].map((key, index) => ({
      ...presentSide(match?.sides?.[key], match, participants, rounds),
      setsLabel: sets.hasSets ? String(index === 0 ? sets.entry1 : sets.entry2) : '',
    })),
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
  const third = selectedNumber && selectedNumber === lastNumber ? payload?.third_place?.match : null

  return {
    rounds: rounds.map((round) => ({
      number: roundQueryValue(round?.number),
      label: typeof round?.label === 'string' ? round.label.trim() : '',
      selected: roundQueryValue(round?.number) === selectedNumber,
    })),
    showSelector: numbers.length > 1,
    roundLabel: typeof selected?.label === 'string' ? selected.label.trim() : '',
    matches: (Array.isArray(selected?.matches) ? selected.matches : []).map((match) => presentMatch(match, participants, rounds)),
    thirdPlace: third ? presentMatch(third, participants, rounds) : null,
  }
}
