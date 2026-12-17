import { publicParticipantBadge, visibleParticipantName } from './publicCompetitionDisplay.js'

const QUALIFICATION_LABELS = {
  pending: 'Por definir',
  qualifying_zone: 'Zona de clasificación',
  pending_tiebreak: 'Desempate pendiente',
  qualified: 'Clasificado',
  not_qualified: 'No clasificado',
}

const RESOLVED = new Set(['qualified', 'not_qualified', 'ineligible'])

function positiveInteger(value) {
  const number = Number(value)

  return Number.isInteger(number) && number > 0 ? number : null
}

export function standingsCoverParticipants(group) {
  const participants = Array.isArray(group?.participants) ? group.participants : []
  const rows = Array.isArray(group?.standings?.rows) ? group.standings.rows : []

  if (participants.length === 0 || rows.length === 0) {
    return false
  }

  const participantIds = []

  for (const participant of participants) {
    const key = positiveInteger(participant?.entry_id)

    if (!key) {
      return false
    }

    participantIds.push(key)
  }

  const rowIds = []

  for (const row of rows) {
    const key = positiveInteger(row?.entry_id)

    if (!key) {
      return false
    }

    rowIds.push(key)
  }

  if (new Set(participantIds).size !== participantIds.length || new Set(rowIds).size !== rowIds.length) {
    return false
  }

  if (participantIds.length !== rowIds.length) {
    return false
  }

  const covered = new Set(rowIds)

  return participantIds.every((id) => covered.has(id))
}

function participantIndex(participants) {
  const index = new Map()

  for (const participant of Array.isArray(participants) ? participants : []) {
    const key = positiveInteger(participant?.entry_id)

    if (key) {
      index.set(key, participant)
    }
  }

  return index
}

function stat(value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    return '—'
  }

  return String(value)
}

function qualificationOf(code, participant) {
  if (code === 'ineligible') {
    const badge = publicParticipantBadge(participant?.status)

    if (badge) {
      return { label: badge.label, tone: badge.code }
    }

    if (participant?.status?.code === 'withdrawn') {
      return { label: 'Retirado', tone: 'withdrawn' }
    }

    if (participant?.status?.code === 'disqualified') {
      return { label: 'Descalificado', tone: 'disqualified' }
    }

    return { label: 'No elegible', tone: 'ineligible' }
  }

  const label = QUALIFICATION_LABELS[code]

  return label ? { label, tone: code } : { label: '', tone: '' }
}

export function presentPublicGroupStandings(group) {
  const participants = Array.isArray(group?.participants) ? group.participants : []
  const index = participantIndex(participants)
  const standings = group?.standings ?? {}
  const source = Array.isArray(standings.rows) ? standings.rows : []
  const rows = source.map((row, position) => {
    const key = positiveInteger(row?.entry_id)
    const participant = key ? index.get(key) : null
    const qualification = qualificationOf(row?.qualification, participant)

    return {
      key: key ? `entry:${key}` : `row:${position}`,
      position: positiveInteger(row?.position) ? String(row.position) : '—',
      name: participant ? visibleParticipantName(participant.display_name) : '—',
      played: stat(row?.played),
      won: stat(row?.won),
      lost: stat(row?.lost),
      qualification: qualification.label,
      tone: qualification.tone,
      code: typeof row?.qualification === 'string' ? row.qualification : '',
    }
  })
  const provisional = standings.provisional === true
  const pendingTiebreak = standings.pending_tiebreak === true
  const classificationDefined = rows.length > 0 && rows.every((row) => RESOLVED.has(row.code))
  const unresolved = rows.some((row) => !RESOLVED.has(row.code))
  const onlyTiebreak = unresolved && rows.every((row) => RESOLVED.has(row.code) || row.code === 'pending_tiebreak')
  const notices = []

  if (provisional) {
    notices.push('Tabla provisoria.')
  }

  if (classificationDefined) {
    notices.push('Clasificación definida.')
  }

  if (pendingTiebreak) {
    notices.push('Hay un desempate pendiente.')
  }

  if (!provisional && unresolved && !(pendingTiebreak && onlyTiebreak)) {
    notices.push('La clasificación todavía no está definida.')
  }

  return {
    visible: participants.length > 0 || rows.length > 0,
    isEmpty: rows.length === 0,
    notices,
    rows,
  }
}
