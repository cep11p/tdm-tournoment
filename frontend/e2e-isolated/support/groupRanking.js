/** Seis jugadores del seed demo. Apellidos únicos en el catálogo. */
export const PLAYERS = [
  'Carlos Perez',
  'Juan Gomez',
  'Pedro Ruiz',
  'Marcos Diaz',
  'Luis Lopez',
  'Martin Castro',
]

export function compareNames(left, right) {
  return left.localeCompare(right, 'es', { sensitivity: 'base' })
}

/**
 * 1.º, 2.º y 3.º por nombre visible. No usa el sorteo ni el orden de la tabla.
 */
export function rankGroup(names) {
  if (!Array.isArray(names) || names.length !== 3) {
    throw new Error(`Un grupo de S1 tiene 3 jugadores. Llegaron ${names?.length ?? 0}.`)
  }

  const ranked = [...names].sort(compareNames)

  return {
    first: ranked[0],
    second: ranked[1],
    third: ranked[2],
  }
}

export function originLabel(position, groupName) {
  return `${position}.º · ${groupName}`
}

export function betterPlayer(left, right, ranked) {
  const order = [ranked.first, ranked.second, ranked.third]
  const leftRank = order.indexOf(left)
  const rightRank = order.indexOf(right)

  if (leftRank === -1 || rightRank === -1 || leftRank === rightRank) {
    throw new Error(`El partido ${left} vs ${right} no está en el grupo.`)
  }

  return leftRank < rightRank ? left : right
}

/**
 * Llave de 2 grupos × 2 clasificados.
 * Semifinales: A1-B2 y B1-A2. A igual posición, gana Grupo A.
 */
export function knockoutPlan(groupA, groupB) {
  const final = {
    winner: groupA.first,
    loser: groupB.first,
    origins: {
      [groupA.first]: originLabel(1, 'Grupo A'),
      [groupB.first]: originLabel(1, 'Grupo B'),
    },
  }
  const third = {
    winner: groupA.second,
    loser: groupB.second,
    origins: {
      [groupA.second]: originLabel(2, 'Grupo A'),
      [groupB.second]: originLabel(2, 'Grupo B'),
    },
  }

  return {
    semifinals: [
      {
        winner: groupA.first,
        loser: groupB.second,
        origins: {
          [groupA.first]: originLabel(1, 'Grupo A'),
          [groupB.second]: originLabel(2, 'Grupo B'),
        },
      },
      {
        winner: groupB.first,
        loser: groupA.second,
        origins: {
          [groupB.first]: originLabel(1, 'Grupo B'),
          [groupA.second]: originLabel(2, 'Grupo A'),
        },
      },
    ],
    third,
    final,
    eliminated: [groupA.third, groupB.third],
  }
}

export function isSamePair(left, right, pair) {
  return (left === pair[0] && right === pair[1]) || (left === pair[1] && right === pair[0])
}
