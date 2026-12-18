import { defaultPublicRound, groupQueryValue, roundQueryValue } from './publicCompetitionDisplay.js'

export function emptyPublicCompetitionContext() {
  return { group: '', knockout: { round: '', view: '' } }
}

// Registra lo que la ficha muestra después de normalizar la URL.
export function rememberPublicCompetitionContext(context, resolved) {
  const current = context ?? emptyPublicCompetitionContext()

  if (resolved?.section === 'groups' && resolved.group) {
    return { ...current, group: resolved.group }
  }

  if (resolved?.section === 'knockout') {
    return {
      ...current,
      knockout: {
        round: resolved.round || current.knockout.round,
        view: resolved.view === 'bracket' ? 'bracket' : '',
      },
    }
  }

  return current
}

export function publicGroupsTarget(context, groups) {
  const remembered = groupQueryValue(context?.group)
  const ids = Array.isArray(groups) ? groups.map((group) => groupQueryValue(group?.id)).filter(Boolean) : null

  if (ids === null) {
    return remembered
  }

  return ids.includes(remembered) ? remembered : (ids[0] ?? '')
}

export function publicKnockoutTarget(context, bracket) {
  const remembered = roundQueryValue(context?.knockout?.round)
  const view = context?.knockout?.view === 'bracket' ? 'bracket' : ''

  if (!bracket) {
    return { round: remembered, view }
  }

  if (bracket.available !== true) {
    return { round: '', view }
  }

  const numbers = (Array.isArray(bracket.rounds) ? bracket.rounds : [])
    .map((round) => roundQueryValue(round?.number))
    .filter(Boolean)

  return {
    round: numbers.includes(remembered) ? remembered : defaultPublicRound(bracket.rounds),
    view,
  }
}
