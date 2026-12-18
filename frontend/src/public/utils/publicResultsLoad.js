import { isPublicResultsPayload } from './publicResults.js'

function resultsLoadError(error) {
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

  if (status === 500) {
    return 'server'
  }

  return 'network'
}

export function createPublicResultsLoader({ showResults }) {
  let generation = 0
  let cacheKey = ''
  let pendingKey = ''
  const state = {
    results: null,
    errorKind: '',
    isLoading: false,
  }

  const snapshot = () => ({
    results: state.results,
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
    state.results = null
    state.errorKind = ''
    state.isLoading = false
  }

  async function load(publicId, competitionId, onChange = () => {}, { force = false } = {}) {
    const key = `${String(publicId)}:${String(competitionId)}`

    if (!force && cacheKey === key && state.errorKind === '' && state.results) {
      onChange(snapshot())

      return snapshot()
    }

    if (!force && pendingKey === key && state.isLoading) {
      return snapshot()
    }

    const token = ++generation
    pendingKey = key
    state.results = null
    state.errorKind = ''
    state.isLoading = true
    publish(token, onChange)

    let data

    try {
      data = await showResults(publicId, competitionId)
    } catch (error) {
      if (token !== generation) {
        return snapshot()
      }

      cacheKey = ''
      pendingKey = ''
      state.results = null
      state.errorKind = resultsLoadError(error)
      state.isLoading = false
      publish(token, onChange)

      return snapshot()
    }

    if (token !== generation) {
      return snapshot()
    }

    pendingKey = ''

    if (!isPublicResultsPayload(data)) {
      cacheKey = ''
      state.results = null
      state.errorKind = 'malformed'
    } else {
      cacheKey = key
      state.results = data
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
