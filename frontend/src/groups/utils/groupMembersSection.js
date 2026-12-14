export function groupMembersSummary({
  countLabel = '',
  qualifiedCount = 0,
  showQualified = false,
} = {}) {
  const parts = [countLabel].filter(Boolean)

  if (showQualified) {
    parts.push(`${qualifiedCount} clasificado${qualifiedCount === 1 ? '' : 's'}`)
  }

  return parts.join(' · ')
}

export function groupMembersContext({
  hasStandings = false,
  requiresManualTiebreak = false,
  hasStaleManualTiebreaks = false,
} = {}) {
  return [
    hasStandings ? 'standings' : 'members',
    requiresManualTiebreak ? 'tiebreak' : 'ok',
    hasStaleManualTiebreaks ? 'stale' : 'fresh',
  ].join(':')
}

export function defaultGroupMembersOpen() {
  return true
}

export function countQualifiedStandings(rows) {
  return (Array.isArray(rows) ? rows : []).filter((row) =>
    ['qualified', 'provisional_qualified'].includes(row?.qualification?.kind),
  ).length
}
