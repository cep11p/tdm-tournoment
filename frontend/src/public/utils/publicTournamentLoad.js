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

  return 'network'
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

    try {
      const tournament = await tournamentRequest

      if (token !== generation) {
        return snapshot()
      }

      if (tournament == null) {
        state.errorKind = 'unavailable'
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

      state.competitions = Array.isArray(list) ? list : []
      state.errorKind = ''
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
