export function publicTournamentLoadError(error) {
  if (!error?.response) {
    return 'network'
  }

  const status = error.response.status

  if (status === 404 || status === 401) {
    return 'unavailable'
  }

  return 'network'
}
