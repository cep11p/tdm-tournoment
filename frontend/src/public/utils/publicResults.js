function positiveId(value) {
  return Number.isInteger(value) && value > 0
}

function participantRow(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }

  if (!positiveId(value.entry_id) || typeof value.display_name !== 'string' || value.display_name === '') {
    return null
  }

  return { entryId: value.entry_id, name: value.display_name }
}

function standingRow(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }

  const position = value.position
  const rangeEnd = value.position_range_end

  if (!positiveId(value.entry_id) || !positiveId(position) || !positiveId(rangeEnd) || rangeEnd < position) {
    return null
  }

  if (typeof value.tied !== 'boolean' || value.tied !== (position !== rangeEnd)) {
    return null
  }

  return {
    entryId: value.entry_id,
    position,
    rangeEnd,
    tied: value.tied,
  }
}

function sameIds(left, right) {
  if (left.length !== right.length) {
    return false
  }

  const known = new Set(left)

  return right.every((id) => known.has(id))
}

function podiumShape(podium, ids) {
  if (!podium || typeof podium !== 'object' || Array.isArray(podium)) {
    return false
  }

  const champion = podium.champion_entry_id
  const runnerUp = podium.runner_up_entry_id
  const thirds = podium.third_place_entry_ids
  const fourth = podium.fourth_place_entry_id

  if (!positiveId(champion) || !positiveId(runnerUp) || champion === runnerUp || !ids.has(champion) || !ids.has(runnerUp)) {
    return false
  }

  if (!Array.isArray(thirds) || thirds.length > 2 || !thirds.every((id) => positiveId(id) && ids.has(id))) {
    return false
  }

  if (new Set(thirds).size !== thirds.length || thirds.includes(champion) || thirds.includes(runnerUp)) {
    return false
  }

  if (fourth !== null && (!positiveId(fourth) || !ids.has(fourth) || fourth === champion || fourth === runnerUp || thirds.includes(fourth))) {
    return false
  }

  return true
}

export function isPublicResultsPayload(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.available !== 'boolean') {
    return false
  }

  if (!Array.isArray(data.participants) || !Array.isArray(data.standings)) {
    return false
  }

  if (data.available === false) {
    return data.third_place_mode == null
      && data.podium == null
      && data.participants.length === 0
      && data.standings.length === 0
  }

  const mode = data.third_place_mode

  if (!mode || typeof mode !== 'object' || Array.isArray(mode) || typeof mode.code !== 'string' || typeof mode.label !== 'string') {
    return false
  }

  const participants = data.participants.map(participantRow)
  const standings = data.standings.map(standingRow)

  if (participants.some((row) => row == null) || standings.some((row) => row == null)) {
    return false
  }

  const participantIds = participants.map((row) => row.entryId)
  const standingIds = standings.map((row) => row.entryId)

  if (new Set(participantIds).size !== participantIds.length || !sameIds(participantIds, standingIds)) {
    return false
  }

  return podiumShape(data.podium, new Set(participantIds))
}

export function publishedName(displayName) {
  const text = typeof displayName === 'string' ? displayName : ''

  return {
    text,
    parts: text.includes(' / ') ? text.split(' / ') : [text],
  }
}

export function positionLabel(position, rangeEnd) {
  const start = `${position}.º`

  if (position === rangeEnd) {
    return start
  }

  return `${start}–${rangeEnd}.º`
}

export function resultsCountLabel(count, type) {
  const value = Number.isInteger(count) && count >= 0 ? count : 0

  if (type === 'doubles') {
    return value === 1 ? '1 pareja' : `${value} parejas`
  }

  return value === 1 ? '1 participante' : `${value} participantes`
}

function named(participants, entryId) {
  const participant = participants.find((item) => item.entry_id === entryId)
  const name = publishedName(participant.display_name)

  return { entryId, ...name }
}

export function presentPublicResults(data, type) {
  if (!isPublicResultsPayload(data)) {
    return null
  }

  if (data.available === false) {
    return { available: false }
  }

  const thirds = data.podium.third_place_entry_ids
  const places = new Map([
    [data.podium.champion_entry_id, 'gold'],
    [data.podium.runner_up_entry_id, 'silver'],
    ...thirds.map((entryId) => [entryId, 'bronze']),
  ])

  return {
    available: true,
    headline: resultsCountLabel(data.participants.length, type),
    podium: {
      champion: named(data.participants, data.podium.champion_entry_id),
      runnerUp: named(data.participants, data.podium.runner_up_entry_id),
      thirds: thirds.map((entryId) => named(data.participants, entryId)),
      shared: thirds.length === 2,
    },
    standings: data.standings.map((row) => ({
      entryId: row.entry_id,
      ...publishedName(data.participants.find((item) => item.entry_id === row.entry_id).display_name),
      label: positionLabel(row.position, row.position_range_end),
      band: `${row.position}-${row.position_range_end}`,
      tied: row.tied,
      tone: places.get(row.entry_id) ?? '',
    })),
  }
}
