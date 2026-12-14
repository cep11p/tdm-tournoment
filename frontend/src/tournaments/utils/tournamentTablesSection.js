export function tournamentTablesSummary(tables) {
  const list = Array.isArray(tables) ? tables : []
  const total = list.length
  const active = list.filter((table) => table?.active).length

  return `${total} mesa${total === 1 ? '' : 's'} · ${active} activa${active === 1 ? '' : 's'}`
}

export function defaultTournamentTablesOpen({ status, tableCount } = {}) {
  if (!tableCount) {
    return true
  }

  return status === 'draft' || !status
}

export function tournamentTablesContext({ status, tableCount } = {}) {
  return `${status ?? ''}:${tableCount > 0 ? 'has' : 'empty'}`
}
