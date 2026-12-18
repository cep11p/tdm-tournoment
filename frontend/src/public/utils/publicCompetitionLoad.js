import { isPublicTournamentPayload, publicTournamentLoadError } from './publicTournamentLoad.js'

export function isPublicCompetitionPayload(data) {
  return Boolean(data)
    && typeof data === 'object'
    && !Array.isArray(data)
    && /^[1-9]\d*$/.test(String(data.id ?? ''))
    && typeof data.name === 'string'
    && (data.type === 'singles' || data.type === 'doubles')
}

export function createPublicCompetitionLoader({ showTournament, showCompetition }) {
  let generation = 0
  const state = {
    tournament: null,
    competition: null,
    errorKind: '',
    isLoading: false,
  }

  const snapshot = () => ({
    tournament: state.tournament,
    competition: state.competition,
    errorKind: state.errorKind,
    isLoading: state.isLoading,
  })

  async function load(publicId, competitionId, onChange = () => {}) {
    const token = ++generation

    const publish = () => {
      if (token === generation) {
        onChange(snapshot())
      }
    }

    state.tournament = null
    state.competition = null
    state.errorKind = ''
    state.isLoading = true
    publish()

    const [tournamentResult, competitionResult] = await Promise.allSettled([
      showTournament(publicId),
      showCompetition(publicId, competitionId),
    ])

    if (token !== generation) {
      return snapshot()
    }

    if (tournamentResult.status === 'rejected' || !isPublicTournamentPayload(tournamentResult.value)) {
      state.tournament = null
      state.competition = null
      state.errorKind = tournamentResult.status === 'rejected'
        ? publicTournamentLoadError(tournamentResult.reason)
        : 'malformed'
      state.isLoading = false
      publish()

      return snapshot()
    }

    state.tournament = tournamentResult.value

    if (competitionResult.status === 'rejected') {
      const kind = publicTournamentLoadError(competitionResult.reason)

      state.competition = null
      state.errorKind = kind === 'unavailable' ? 'unavailable_competition' : kind
    } else if (!isPublicCompetitionPayload(competitionResult.value)) {
      state.competition = null
      state.errorKind = 'malformed'
    } else {
      state.competition = competitionResult.value
      state.errorKind = ''
    }

    state.isLoading = false
    publish()

    return snapshot()
  }

  function invalidate() {
    generation += 1
  }

  return {
    get state() {
      return snapshot()
    },
    load,
    invalidate,
  }
}
