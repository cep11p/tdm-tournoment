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
