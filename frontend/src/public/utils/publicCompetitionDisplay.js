export function modalityFilterOptions(competitions) {
  const types = new Set((competitions ?? []).map((competition) => competition?.type))

  if (!types.has('singles') || !types.has('doubles')) {
    return []
  }

  return [
    { value: 'all', label: 'Todas' },
    { value: 'singles', label: 'Singles' },
    { value: 'doubles', label: 'Dobles' },
  ]
}

export function activeModality(competitions, modality) {
  const options = modalityFilterOptions(competitions)

  if (options.length === 0) {
    return 'all'
  }

  if (options.some((option) => option.value === modality)) {
    return modality
  }

  return 'all'
}

export function filterCompetitions(competitions, modality) {
  const list = Array.isArray(competitions) ? competitions : []

  if (!modality || modality === 'all') {
    return list
  }

  return list.filter((competition) => competition?.type === modality)
}

export function modalityLabel(type) {
  if (type === 'singles') {
    return 'Singles'
  }

  if (type === 'doubles') {
    return 'Dobles'
  }

  return ''
}

const PUBLIC_STATUS_BADGE_CLASSES = {
  upcoming: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  in_progress: 'bg-sky-100 text-sky-800 dark:bg-sky-900/60 dark:text-sky-200',
  completed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200',
  not_played: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300',
}

const PUBLIC_TOURNAMENT_STATUS_CLASSES = {
  draft: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  in_progress: 'bg-sky-100 text-sky-800 dark:bg-sky-900/60 dark:text-sky-200',
  finished: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200',
}

export function publicStatusBadgeClasses(code) {
  return PUBLIC_STATUS_BADGE_CLASSES[code] ?? PUBLIC_STATUS_BADGE_CLASSES.upcoming
}

export function publicTournamentStatusClasses(code) {
  return PUBLIC_TOURNAMENT_STATUS_CLASSES[code] ?? PUBLIC_TOURNAMENT_STATUS_CLASSES.draft
}

export function visibleStageLabel(competition) {
  return competition?.stage?.label || ''
}

export function participantCountLabel(competition) {
  const count = Number(competition?.participants_count ?? 0)
  const safeCount = Number.isFinite(count) ? count : 0

  if (competition?.type === 'doubles') {
    return safeCount === 1 ? '1 pareja inscripta' : `${safeCount} parejas inscriptas`
  }

  return safeCount === 1 ? '1 jugador inscripto' : `${safeCount} jugadores inscriptos`
}

export function emptyFilterMessage(modality) {
  if (modality === 'singles') {
    return 'No hay competencias de singles.'
  }

  if (modality === 'doubles') {
    return 'No hay competencias de dobles.'
  }

  return 'No hay competencias para este filtro.'
}

export function modalityQueryValue(value) {
  const candidate = Array.isArray(value) ? value[0] : value

  if (candidate === 'singles' || candidate === 'doubles') {
    return candidate
  }

  return 'all'
}

export function modalitySearch(modality) {
  const value = modalityQueryValue(modality)

  if (value === 'all') {
    return {}
  }

  return { modality: value }
}

export function publicTournamentLocation(publicId, modality) {
  return {
    name: 'public-tournament',
    params: { publicId: String(publicId ?? '') },
    query: modalitySearch(modality),
  }
}

export function publicCompetitionLocation(publicId, competitionId, modality) {
  return {
    name: 'public-competition',
    params: {
      publicId: String(publicId ?? ''),
      competitionId: String(competitionId ?? ''),
    },
    query: modalitySearch(modality),
  }
}

export function sectionQueryValue(value) {
  const candidate = Array.isArray(value) ? value[0] : value

  if (candidate === 'groups' || candidate === 'knockout' || candidate === 'results') {
    return candidate
  }

  return ''
}

export function showsResultsSection(competition) {
  return competition?.status?.code === 'completed'
}

function positiveQueryId(value) {
  const candidate = Array.isArray(value) ? value[0] : value

  if (typeof candidate !== 'string' && typeof candidate !== 'number') {
    return ''
  }

  const text = String(candidate)

  return /^[1-9]\d*$/.test(text) ? text : ''
}

export function groupQueryValue(value) {
  return positiveQueryId(value)
}

export function roundQueryValue(value) {
  return positiveQueryId(value)
}

export function bracketViewQueryValue(value) {
  const candidate = Array.isArray(value) ? value[0] : value

  return candidate === 'bracket' ? 'bracket' : ''
}

export function defaultPublicRound(rounds) {
  const list = Array.isArray(rounds) ? rounds : []
  let first = ''
  let lastPersisted = ''

  for (const round of list) {
    const number = roundQueryValue(round?.number)

    if (!number) {
      continue
    }

    if (!first) {
      first = number
    }

    const matches = Array.isArray(round?.matches) ? round.matches : []

    if (matches.some((match) => match?.persistence === 'persisted')) {
      lastPersisted = number
    }
  }

  return lastPersisted || first
}

function queryField(source, key) {
  if (!source || source[key] == null || source[key] === '') {
    return ''
  }

  if (Array.isArray(source[key])) {
    return `array:${source[key].map((item) => String(item)).join('\0')}`
  }

  return String(source[key])
}

export function samePublicCompetitionQuery(current, next) {
  return ['modality', 'section', 'group', 'round', 'view'].every((key) => queryField(current, key) === queryField(next, key))
}

export function resolvePublicCompetitionNavigation({
  modality,
  section,
  group,
  round,
  view,
  hasGroupStage = false,
  resultsAvailable = false,
  groups = null,
  rounds = null,
} = {}) {
  const modalityValue = modalityQueryValue(modality)
  const requested = sectionQueryValue(section)
  let sectionValue = requested === 'groups' && !hasGroupStage ? '' : requested

  if (sectionValue === 'results' && resultsAvailable !== true) {
    sectionValue = ''
  }

  let groupValue = sectionValue === 'groups' ? groupQueryValue(group) : ''
  let roundValue = sectionValue === 'knockout' ? roundQueryValue(round) : ''
  const viewValue = sectionValue === 'knockout' ? bracketViewQueryValue(view) : ''

  if (sectionValue === 'groups' && Array.isArray(groups)) {
    const ids = groups.map((item) => groupQueryValue(item?.id)).filter(Boolean)

    if (ids.length === 0 || !ids.includes(groupValue)) {
      groupValue = ids[0] ?? ''
    }
  }

  if (sectionValue === 'knockout' && Array.isArray(rounds)) {
    const numbers = rounds.map((item) => roundQueryValue(item?.number)).filter(Boolean)

    if (!numbers.includes(roundValue)) {
      roundValue = defaultPublicRound(rounds)
    }
  }

  const query = modalitySearch(modalityValue)

  if (sectionValue === 'groups') {
    query.section = 'groups'

    if (groupValue) {
      query.group = groupValue
    }
  }

  if (sectionValue === 'knockout') {
    query.section = 'knockout'

    if (roundValue) {
      query.round = roundValue
    }

    if (viewValue) {
      query.view = viewValue
    }
  }

  if (sectionValue === 'results') {
    query.section = 'results'
  }

  return {
    modality: modalityValue,
    section: sectionValue,
    group: groupValue,
    round: roundValue,
    view: viewValue,
    query,
  }
}

export function publicGroupsLocation(publicId, competitionId, modality, groupId) {
  return {
    name: 'public-competition',
    params: {
      publicId: String(publicId ?? ''),
      competitionId: String(competitionId ?? ''),
    },
    query: resolvePublicCompetitionNavigation({
      modality,
      section: 'groups',
      group: groupId,
      hasGroupStage: true,
    }).query,
  }
}

export function publicResultsLocation(publicId, competitionId, modality) {
  return {
    name: 'public-competition',
    params: {
      publicId: String(publicId ?? ''),
      competitionId: String(competitionId ?? ''),
    },
    query: resolvePublicCompetitionNavigation({
      modality,
      section: 'results',
      resultsAvailable: true,
    }).query,
  }
}

export function publicKnockoutLocation(publicId, competitionId, modality, roundId, view) {
  return {
    name: 'public-competition',
    params: {
      publicId: String(publicId ?? ''),
      competitionId: String(competitionId ?? ''),
    },
    query: resolvePublicCompetitionNavigation({
      modality,
      section: 'knockout',
      round: roundId,
      view,
    }).query,
  }
}

function countedLabel(count, singular, plural) {
  const value = Number(count)
  const safe = Number.isInteger(value) && value >= 0 ? value : 0

  return safe === 1 ? `1 ${singular}` : `${safe} ${plural}`
}

export function groupParticipantCountLabel(count, type) {
  if (type === 'doubles') {
    return countedLabel(count, 'pareja', 'parejas')
  }

  return countedLabel(count, 'jugador', 'jugadores')
}

export function groupMatchCountLabel(count) {
  return countedLabel(count, 'partido', 'partidos')
}

export function groupHeadline(group, type) {
  const participants = Array.isArray(group?.participants) ? group.participants.length : 0
  const matches = Array.isArray(group?.games) ? group.games.length : 0

  return `${groupParticipantCountLabel(participants, type)} · ${groupMatchCountLabel(matches)}`
}

export function groupQualificationLabel(value) {
  if (value == null || value === '') {
    return ''
  }

  const count = Number(value)

  if (!Number.isInteger(count) || count < 0) {
    return ''
  }

  return count === 1 ? '1 cupo de clasificación' : `${count} cupos de clasificación`
}

export function showsGroupSelector(groups) {
  return Array.isArray(groups) && groups.length > 1
}

export function selectedPublicGroup(groups, groupId) {
  if (!Array.isArray(groups) || groups.length === 0) {
    return null
  }

  const wanted = groupQueryValue(groupId)

  return groups.find((group) => groupQueryValue(group?.id) === wanted) ?? groups[0]
}

export function publicParticipantBadge(status) {
  const code = status?.code

  if (code !== 'withdrawn' && code !== 'disqualified') {
    return null
  }

  const label = typeof status?.label === 'string' ? status.label.trim() : ''

  return label ? { code, label } : null
}

export function visibleParticipantName(name) {
  const text = typeof name === 'string' ? name.trim() : ''

  return text || '—'
}

export function visibleCategory(competition) {
  const category = typeof competition?.category === 'string' ? competition.category.trim() : ''
  const name = typeof competition?.name === 'string' ? competition.name.trim() : ''

  if (!category) {
    return ''
  }

  if (category.localeCompare(name, 'es', { sensitivity: 'accent' }) === 0) {
    return ''
  }

  return category
}

export function formatSummary(competition) {
  const label = competition?.format?.label

  return typeof label === 'string' ? label.trim() : ''
}

export function pointsPerSetLabel(competition) {
  const points = Number(competition?.rules?.points_per_set)

  if (!Number.isInteger(points) || points < 0) {
    return ''
  }

  return points === 1 ? '1 punto por set' : `${points} puntos por set`
}

export function qualifiedPerGroupLabel(competition) {
  if (competition?.format?.has_group_stage !== true) {
    return ''
  }

  const count = Number(competition?.rules?.qualified_per_group)

  if (!Number.isInteger(count) || count < 1) {
    return ''
  }

  if (competition?.type === 'doubles') {
    return count === 1 ? '1 pareja clasifica por grupo' : `${count} parejas clasifican por grupo`
  }

  return count === 1 ? '1 jugador clasifica por grupo' : `${count} jugadores clasifican por grupo`
}

function bestOfLabel(value) {
  const count = Number(value)

  if (!Number.isInteger(count) || count < 1) {
    return ''
  }

  return count === 1 ? 'Mejor de 1 set' : `Mejor de ${count} sets`
}

export function matchFormatLines(competition) {
  const rules = competition?.rules

  if (!rules || typeof rules !== 'object') {
    return []
  }

  const lines = []
  const phases = []

  if (competition?.format?.has_group_stage === true) {
    phases.push(['group_stage_best_of', 'Fase de grupos'])
  }

  phases.push(
    ['knockout_stage_best_of', 'Eliminatorias'],
    ['semifinal_best_of', 'Semifinales'],
    ['final_best_of', 'Final'],
  )

  for (const [key, phase] of phases) {
    const label = bestOfLabel(rules[key])

    if (label) {
      lines.push({ phase, label })
    }
  }

  const thirdPlace = rules.third_place_mode?.label

  if (typeof thirdPlace === 'string' && thirdPlace.trim()) {
    lines.push({ phase: 'Tercer puesto', label: thirdPlace.trim() })
  }

  return lines
}

const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
]

function spanishDate(value) {
  const [year, month, day] = String(value).split('-')
  const monthName = MONTHS[Number(month) - 1]
  const dayNumber = Number(day)

  if (!year || !monthName || !dayNumber) {
    return null
  }

  return { year, monthName, day: String(dayNumber) }
}

export function formatPublicDate(value) {
  const date = value ? spanishDate(value) : null

  if (!date) {
    return value ? String(value) : ''
  }

  return `${date.day} de ${date.monthName} de ${date.year}`
}

export function formatPublicDateRange(start, end) {
  const startDate = start ? spanishDate(start) : null
  const endDate = end ? spanishDate(end) : null

  if (!startDate) {
    return endDate ? formatPublicDate(end) : ''
  }

  if (!endDate || (startDate.day === endDate.day && startDate.monthName === endDate.monthName && startDate.year === endDate.year)) {
    return formatPublicDate(start)
  }

  if (startDate.year === endDate.year && startDate.monthName === endDate.monthName) {
    return `${startDate.day} al ${endDate.day} de ${startDate.monthName} de ${startDate.year}`
  }

  if (startDate.year === endDate.year) {
    return `${startDate.day} de ${startDate.monthName} al ${endDate.day} de ${endDate.monthName} de ${startDate.year}`
  }

  return `${formatPublicDate(start)} al ${formatPublicDate(end)}`
}
