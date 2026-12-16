import { publicTournamentLoadError } from './publicTournamentLoad.js'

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

    if (tournamentResult.status === 'rejected' || tournamentResult.value == null) {
      state.tournament = null
      state.competition = null
      state.errorKind = publicTournamentLoadError(
        tournamentResult.status === 'rejected'
          ? tournamentResult.reason
          : { response: { status: 404 } },
      )
      state.isLoading = false
      publish()

      return snapshot()
    }

    state.tournament = tournamentResult.value

    if (competitionResult.status === 'rejected' || competitionResult.value == null) {
      const kind = publicTournamentLoadError(
        competitionResult.status === 'rejected'
          ? competitionResult.reason
          : { response: { status: 404 } },
      )

      state.competition = null
      state.errorKind = kind === 'unavailable' ? 'unavailable_competition' : kind
    } else {
      state.competition = competitionResult.value
      state.errorKind = ''
    }

    state.isLoading = false
    publish()

    return snapshot()
  }

  return {
    get state() {
      return snapshot()
    },
    load,
  }
}
