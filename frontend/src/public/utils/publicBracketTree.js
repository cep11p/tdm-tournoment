import { roundQueryValue } from './publicCompetitionDisplay.js'

function matchNumber(match, fallback = 0) {
  const number = Number(match?.match_number)

  return Number.isInteger(number) && number > 0 ? number : fallback + 1
}

function orderedMatches(matches) {
  return (Array.isArray(matches) ? matches : [])
    .map((match, index) => ({ match, index }))
    .sort((left, right) => matchNumber(left.match, left.index) - matchNumber(right.match, right.index) || left.index - right.index)
    .map((item) => item.match)
}

function orderedRounds(rounds) {
  return (Array.isArray(rounds) ? rounds : [])
    .map((round) => ({
      number: roundQueryValue(round?.number),
      label: typeof round?.label === 'string' ? round.label : '',
      matches: orderedMatches(round?.matches),
    }))
    .filter((round) => round.number)
    .sort((left, right) => Number(left.number) - Number(right.number))
}

function sameSlots(actual, expected) {
  return Array.isArray(actual)
    && actual.length === expected.length
    && expected.every((slot, index) => actual[index] === slot)
}

function cites(match, roundNumber, nextByNumber) {
  const number = matchNumber(match)
  const destination = Math.floor((number - 1) / 2) + 1
  const next = nextByNumber.get(destination)

  if (!next) {
    return false
  }

  const expected = [
    `main:${roundNumber}:${destination * 2 - 1}`,
    `main:${roundNumber}:${destination * 2}`,
  ]

  if (!sameSlots(next.source_slots, expected)) {
    return false
  }

  return next.source_slots[(number - 1) % 2] === match.slot
}

function pairStarts(match, partner, roundNumber, nextByNumber) {
  if (!partner) {
    return false
  }

  const number = matchNumber(match)

  if (number % 2 !== 1 || matchNumber(partner) !== number + 1) {
    return false
  }

  return cites(match, roundNumber, nextByNumber) && cites(partner, roundNumber, nextByNumber)
}

export function layoutPublicBracket(rounds) {
  const columns = orderedRounds(rounds)

  return columns.map((column, index) => {
    const next = columns[index + 1]
    const nextByNumber = new Map((next?.matches ?? []).map((match) => [matchNumber(match), match]))
    const roundNumber = Number(column.number)
    const matches = column.matches.map((match, matchIndex) => ({
      match,
      pairStart: pairStarts(match, column.matches[matchIndex + 1] ?? null, roundNumber, nextByNumber),
      linked: false,
    }))

    for (let matchIndex = 0; matchIndex < matches.length; matchIndex += 1) {
      if (!matches[matchIndex].pairStart) {
        continue
      }

      matches[matchIndex].linked = true

      if (matches[matchIndex + 1]) {
        matches[matchIndex + 1].linked = true
      }
    }

    return {
      number: column.number,
      label: column.label,
      matches,
    }
  })
}
