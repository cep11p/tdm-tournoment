export const STRAIGHT_SETS = [
  { winnerPoints: 11, loserPoints: 5 },
  { winnerPoints: 11, loserPoints: 5 },
]

/** Dos sets que dejan el partido 1-1. El tercero lo define. */
export const SPLIT_OPENING = [
  { winnerPoints: 11, loserPoints: 5 },
  { winnerPoints: 5, loserPoints: 11 },
]

export const SPLIT_DECIDER = [{ winnerPoints: 11, loserPoints: 5 }]

export function setTally(sets) {
  let winner = 0
  let loser = 0

  for (const set of sets) {
    if (set.winnerPoints === set.loserPoints) {
      throw new Error('Un set no puede empatar.')
    }

    if (set.winnerPoints > set.loserPoints) {
      winner += 1
    } else {
      loser += 1
    }
  }

  return { winner, loser }
}

export function scoresForSides(leftName, rightName, plan) {
  if (leftName === plan.winner && rightName !== plan.winner) {
    return { left: plan.winnerPoints, right: plan.loserPoints }
  }

  if (rightName === plan.winner && leftName !== plan.winner) {
    return { left: plan.loserPoints, right: plan.winnerPoints }
  }

  throw new Error(
    `El set no enfrenta a ${plan.winner}. Los lados son ${leftName ?? '-'} y ${rightName ?? '-'}.`,
  )
}

export async function fillSets(dialog, plans, { fromSet = 1 } = {}) {
  for (let offset = 0; offset < plans.length; offset += 1) {
    const plan = { ...plans[offset] }
    const index = fromSet - 1 + offset
    const left = dialog.locator('[data-score-input]').nth(index * 2)
    const right = dialog.locator('[data-score-input]').nth(index * 2 + 1)
    const scores = scoresForSides(
      await left.getAttribute('placeholder'),
      await right.getAttribute('placeholder'),
      plan,
    )

    await left.fill(String(scores.left))
    await right.fill(String(scores.right))
  }
}

/**
 * Lee los dos primeros sets ya guardados y cuenta sets de cada lado.
 */
export async function lockedOpeningTally(dialog) {
  const inputs = dialog.locator('[data-score-input]')
  const leftName = await inputs.nth(0).getAttribute('placeholder')
  const rightName = await inputs.nth(1).getAttribute('placeholder')
  let leftSets = 0
  let rightSets = 0

  for (const index of [0, 2]) {
    const leftScore = Number(await inputs.nth(index).inputValue())
    const rightScore = Number(await inputs.nth(index + 1).inputValue())

    if (leftScore > rightScore) {
      leftSets += 1
    } else if (rightScore > leftScore) {
      rightSets += 1
    }
  }

  return { leftName, rightName, leftSets, rightSets }
}
