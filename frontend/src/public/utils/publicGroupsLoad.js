import { publicTournamentLoadError } from './publicTournamentLoad.js'

export function createPublicGroupsLoader({ listGroups }) {
  let generation = 0
  let cacheKey = ''
  let pendingKey = ''
  const state = {
    groups: null,
    errorKind: '',
    isLoading: false,
  }

  const snapshot = () => ({
    groups: state.groups,
    errorKind: state.errorKind,
    isLoading: state.isLoading,
  })

  const publish = (token, onChange) => {
    if (token === generation) {
      onChange(snapshot())
    }
  }

  function invalidate() {
    generation += 1
    cacheKey = ''
    pendingKey = ''
    state.groups = null
    state.errorKind = ''
    state.isLoading = false
  }

  async function load(publicId, competitionId, onChange = () => {}, { force = false } = {}) {
    const key = `${String(publicId)}:${String(competitionId)}`

    if (!force && cacheKey === key && state.errorKind === '' && Array.isArray(state.groups)) {
      onChange(snapshot())

      return snapshot()
    }

    if (!force && pendingKey === key && state.isLoading) {
      return snapshot()
    }

    const token = ++generation
    pendingKey = key
    state.groups = null
    state.errorKind = ''
    state.isLoading = true
    publish(token, onChange)

    let data

    try {
      data = await listGroups(publicId, competitionId)
    } catch (error) {
      if (token !== generation) {
        return snapshot()
      }

      cacheKey = ''
      pendingKey = ''
      state.groups = null
      state.errorKind = publicTournamentLoadError(error)
      state.isLoading = false
      publish(token, onChange)

      return snapshot()
    }

    if (token !== generation) {
      return snapshot()
    }

    pendingKey = ''

    if (!Array.isArray(data)) {
      cacheKey = ''
      state.groups = null
      state.errorKind = 'malformed'
    } else {
      cacheKey = key
      state.groups = data
      state.errorKind = ''
    }

    state.isLoading = false
    publish(token, onChange)

    return snapshot()
  }

  return {
    get state() {
      return snapshot()
    },
    load,
    invalidate,
  }
}
