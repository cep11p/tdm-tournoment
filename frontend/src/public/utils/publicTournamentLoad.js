export function publicTournamentLoadError(error) {
  if (!error?.response) {
    return 'network'
  }

  const status = error.response.status

  if (status === 404 || status === 401) {
    return 'unavailable'
  }

  if (status === 429) {
    return 'rate_limit'
  }

  return 'server'
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function positiveId(value) {
  return /^[1-9]\d*$/.test(String(value ?? ''))
}

export function isPublicTournamentPayload(data) {
  return isRecord(data) && typeof data.name === 'string'
}

export function isPublicCompetitionListPayload(data) {
  return Array.isArray(data)
    && data.every((item) => isRecord(item) && positiveId(item.id) && typeof item.name === 'string')
}

export function createPublicTournamentLoader({ show, listCompetitions }) {
  let generation = 0
  const state = {
    tournament: null,
    competitions: [],
    errorKind: '',
    isLoadingTournament: false,
    isLoadingCompetitions: false,
  }

  const snapshot = () => ({
    tournament: state.tournament,
    competitions: state.competitions,
    errorKind: state.errorKind,
    isLoadingTournament: state.isLoadingTournament,
    isLoadingCompetitions: state.isLoadingCompetitions,
  })

  async function load(publicId, onChange = () => {}) {
    const token = ++generation

    const publish = () => {
      if (token === generation) {
        onChange(snapshot())
      }
    }

    state.tournament = null
    state.competitions = []
    state.errorKind = ''
    state.isLoadingTournament = true
    state.isLoadingCompetitions = true
    publish()

    const tournamentRequest = show(publicId)
    const competitionsRequest = listCompetitions(publicId)

    // Si el torneo falla, el listado en curso ya no se espera.
    competitionsRequest.catch(() => {})

    try {
      const tournament = await tournamentRequest

      if (token !== generation) {
        return snapshot()
      }

      if (!isPublicTournamentPayload(tournament)) {
        state.errorKind = 'malformed'
        state.isLoadingTournament = false
        state.isLoadingCompetitions = false
        publish()
        return snapshot()
      }

      state.tournament = tournament
      state.isLoadingTournament = false
      publish()
    } catch (error) {
      if (token !== generation) {
        return snapshot()
      }

      state.tournament = null
      state.competitions = []
      state.errorKind = publicTournamentLoadError(error)
      state.isLoadingTournament = false
      state.isLoadingCompetitions = false
      publish()
      return snapshot()
    }

    try {
      const list = await competitionsRequest

      if (token !== generation) {
        return snapshot()
      }

      if (isPublicCompetitionListPayload(list)) {
        state.competitions = list
        state.errorKind = ''
      } else {
        state.competitions = []
        state.errorKind = 'malformed'
      }
    } catch (error) {
      if (token !== generation) {
        return snapshot()
      }

      const kind = publicTournamentLoadError(error)
      state.competitions = []
      state.errorKind = kind

      if (kind === 'unavailable') {
        state.tournament = null
      }
    } finally {
      if (token === generation) {
        state.isLoadingCompetitions = false
        publish()
      }
    }

    return snapshot()
  }

  return {
    get state() {
      return snapshot()
    },
    load,
  }
}
