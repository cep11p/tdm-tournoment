import { compareNames, originLabel } from './groupRanking.js'

/** Cuatro parejas de 8 jugadores demo. El orden de integrantes define el nombre visible. */
export const PAIRS = [
  { members: ['Carlos Perez', 'Juan Gomez'] },
  { members: ['Pedro Ruiz', 'Marcos Diaz'] },
  { members: ['Luis Lopez', 'Martin Castro'] },
  { members: ['Diego Silva', 'Nicolas Torres'] },
]

export const CHAMPION = 'Carlos Perez / Juan Gomez'

export function pairDisplayName(pair) {
  return pair.members.join(' / ')
}

export function pairMembersLabel(pair) {
  return pair.members.join(' · ')
}

export const PAIR_NAMES = PAIRS.map(pairDisplayName)

export const PLAYERS = PAIRS.flatMap((pair) => pair.members)

export function pairByName(name) {
  const pair = PAIRS.find((item) => pairDisplayName(item) === name)

  if (!pair) {
    throw new Error(`La pareja ${name ?? '-'} no está en S3.`)
  }

  return pair
}

export function betterPairByName(left, right) {
  if (!left || !right || left === right) {
    throw new Error(`El partido ${left ?? '-'} vs ${right ?? '-'} no tiene dos parejas.`)
  }

  pairByName(left)
  pairByName(right)

  return compareNames(left, right) <= 0 ? left : right
}

/**
 * 1.ª y 2.ª por nombre visible de la pareja. No usa el sorteo ni el orden de la tabla.
 */
export function rankGroup(names) {
  if (!Array.isArray(names) || names.length !== 2) {
    throw new Error(`Un grupo de S3 tiene 2 parejas. Llegaron ${names?.length ?? 0}.`)
  }

  if (new Set(names).size !== 2) {
    throw new Error('Un grupo de S3 tiene 2 parejas distintas.')
  }

  for (const name of names) {
    pairByName(name)
  }

  const ranked = [...names].sort(compareNames)

  return {
    first: ranked[0],
    second: ranked[1],
    names: ranked,
  }
}

/**
 * Llave de 2 grupos × 1 clasificado. La final enfrenta a las primeras de cada grupo.
 * Gana el nombre de pareja que queda primero en orden español.
 */
export function planFromGroups(groupANames, groupBNames) {
  const groupA = rankGroup(groupANames)
  const groupB = rankGroup(groupBNames)
  const seen = [...groupA.names, ...groupB.names]

  if (new Set(seen).size !== 4) {
    throw new Error('Los grupos de S3 tienen que cubrir 4 parejas distintas.')
  }

  const winner = betterPairByName(groupA.first, groupB.first)
  const loser = winner === groupA.first ? groupB.first : groupA.first
  const winnerGroup = winner === groupA.first ? 'Grupo A' : 'Grupo B'
  const loserGroup = loser === groupA.first ? 'Grupo A' : 'Grupo B'

  return {
    groupA,
    groupB,
    final: {
      winner,
      loser,
      origins: {
        [winner]: originLabel(1, winnerGroup),
        [loser]: originLabel(1, loserGroup),
      },
    },
    eliminated: [groupA.second, groupB.second],
  }
}

export function expectedClassification(plan) {
  return [
    { display_name: plan.final.winner, position: 1, position_range_end: 1, source: 'final' },
    { display_name: plan.final.loser, position: 2, position_range_end: 2, source: 'final' },
    ...[...plan.eliminated].sort(compareNames).map((display_name) => ({
      display_name,
      position: 3,
      position_range_end: 4,
      source: 'group_stage',
    })),
  ]
}
