import { publicTournamentLoadError } from './publicTournamentLoad.js'

const KINDS = new Set(['confirmed', 'projected', 'unknown', 'bye'])

function validSide(side) {
  return Boolean(side) && typeof side === 'object' && !Array.isArray(side) && KINDS.has(side.kind)
}

function validMatch(match) {
  if (!match || typeof match !== 'object' || Array.isArray(match)) {
    return false
  }

  if (match.persistence !== 'persisted' && match.persistence !== 'projected') {
    return false
  }

  if (typeof match.is_bye !== 'boolean' || typeof match.slot !== 'string' || match.slot.trim() === '') {
    return false
  }

  if (!match.sides || typeof match.sides !== 'object' || Array.isArray(match.sides)) {
    return false
  }

  return validSide(match.sides.entry1) && validSide(match.sides.entry2)
}

export function isPublicBracketPayload(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.available !== 'boolean') {
    return false
  }

  if (!Array.isArray(data.participants) || !Array.isArray(data.rounds)) {
    return false
  }

  if (!data.available) {
    return true
  }

  if (!data.bracket || typeof data.bracket !== 'object' || Array.isArray(data.bracket) || data.rounds.length === 0) {
    return false
  }

  const roundsOk = data.rounds.every((round) => (
    round
    && typeof round === 'object'
    && !Array.isArray(round)
    && /^[1-9]\d*$/.test(String(round.number))
    && typeof round.label === 'string'
    && Array.isArray(round.matches)
    && round.matches.every(validMatch)
  ))

  if (!roundsOk) {
    return false
  }

  const third = data.third_place

  if (!third || typeof third !== 'object' || Array.isArray(third) || !('match' in third)) {
    return false
  }

  return third.match == null || validMatch(third.match)
}

export function createPublicBracketLoader({ showBracket }) {
  let generation = 0
  let cacheKey = ''
  let pendingKey = ''
  const state = {
    bracket: null,
    errorKind: '',
    isLoading: false,
  }

  const snapshot = () => ({
    bracket: state.bracket,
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
    state.bracket = null
    state.errorKind = ''
    state.isLoading = false
  }

  async function load(publicId, competitionId, onChange = () => {}, { force = false } = {}) {
    const key = `${String(publicId)}:${String(competitionId)}`

    if (!force && cacheKey === key && state.errorKind === '' && state.bracket) {
      onChange(snapshot())

      return snapshot()
    }

    if (!force && pendingKey === key && state.isLoading) {
      return snapshot()
    }

    const token = ++generation
    pendingKey = key
    state.bracket = null
    state.errorKind = ''
    state.isLoading = true
    publish(token, onChange)

    let data

    try {
      data = await showBracket(publicId, competitionId)
    } catch (error) {
      if (token !== generation) {
        return snapshot()
      }

      cacheKey = ''
      pendingKey = ''
      state.bracket = null
      state.errorKind = publicTournamentLoadError(error)
      state.isLoading = false
      publish(token, onChange)

      return snapshot()
    }

    if (token !== generation) {
      return snapshot()
    }

    pendingKey = ''

    if (!isPublicBracketPayload(data)) {
      cacheKey = ''
      state.bracket = null
      state.errorKind = 'malformed'
    } else {
      cacheKey = key
      state.bracket = data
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
