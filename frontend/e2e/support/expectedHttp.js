export function closePathForTournament(tournamentId) {
  return `/api/v1/tournaments/${Number(tournamentId)}/close`
}

export function tournamentIdFromClosePath(path) {
  const match = /^\/api\/v1\/tournaments\/(\d+)\/close$/.exec(path ?? '')

  return match ? Number(match[1]) : null
}

export function matchScopedExpectedHttp(rule, request) {
  if (!rule || !request) {
    return false
  }

  return (
    rule.method === request.method &&
    rule.status === request.status &&
    rule.path === request.path &&
    Number(rule.tournamentId) === Number(request.tournamentId) &&
    Number(rule.attempt) === Number(request.attempt)
  )
}

export function matchArmedCloseRejection(rule, { method, status, path }) {
  if (!rule || rule.consumed) {
    return false
  }

  return matchScopedExpectedHttp(rule, {
    method,
    status,
    path,
    tournamentId: tournamentIdFromClosePath(path),
    attempt: rule.attempt,
  })
}

export function isExpectedCloseConsole(rule, status, url) {
  if (!rule || status !== 422 || !url) {
    return false
  }

  try {
    return new URL(url).pathname === rule.path
  } catch {
    return false
  }
}

export function matchArmedHttpRejection(rule, { method, status, path }) {
  if (!rule || rule.consumed) {
    return false
  }

  return rule.method === method && Number(rule.status) === Number(status) && rule.path === path
}

export function isExpectedArmedHttpConsole(rule, status, url) {
  if (!rule || Number(status) !== Number(rule.status) || !url) {
    return false
  }

  try {
    return new URL(url).pathname === rule.path
  } catch {
    return false
  }
}
