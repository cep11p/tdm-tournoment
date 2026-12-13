import { compareNames } from './groupRanking.js'

/** Cuatro jugadores del seed demo. Apellidos únicos en el catálogo. */
export const PLAYERS = ['Carlos Perez', 'Juan Gomez', 'Pedro Ruiz', 'Marcos Diaz']

export function betterByName(left, right) {
  if (!left || !right || left === right) {
    throw new Error(`El partido ${left ?? '-'} vs ${right ?? '-'} no tiene dos jugadores.`)
  }

  return compareNames(left, right) <= 0 ? left : right
}

function matchPlan(left, right) {
  const winner = betterByName(left, right)

  return {
    winner,
    loser: winner === left ? right : left,
    players: [left, right],
  }
}

/**
 * Plan de una llave de 4 a partir de las semifinales observadas.
 * En cada partido gana el nombre que queda primero en orden español.
 */
export function planFromSemifinals(pairs) {
  if (!Array.isArray(pairs) || pairs.length !== 2) {
    throw new Error(`S2 espera 2 semifinales. Llegaron ${pairs?.length ?? 0}.`)
  }

  const semifinals = pairs.map((pair) => {
    if (!Array.isArray(pair) || pair.length !== 2) {
      throw new Error('Cada semifinal enfrenta a 2 jugadores.')
    }

    return matchPlan(pair[0], pair[1])
  })

  const names = semifinals.flatMap((match) => match.players)

  if (new Set(names).size !== 4) {
    throw new Error('Las semifinales de S2 tienen que cubrir 4 jugadores distintos.')
  }

  return {
    semifinals,
    final: matchPlan(semifinals[0].winner, semifinals[1].winner),
    third: matchPlan(semifinals[0].loser, semifinals[1].loser),
  }
}

export function expectedClassification(plan) {
  return [
    { display_name: plan.final.winner, position: 1, position_range_end: 1, source: 'final' },
    { display_name: plan.final.loser, position: 2, position_range_end: 2, source: 'final' },
    {
      display_name: plan.third.winner,
      position: 3,
      position_range_end: 3,
      source: 'third_place_playoff',
    },
    {
      display_name: plan.third.loser,
      position: 4,
      position_range_end: 4,
      source: 'third_place_playoff',
    },
  ]
}

/** Tres jugadores del seed demo para eliminación directa con un BYE. */
export const BYE_PLAYERS = ['Carlos Perez', 'Juan Gomez', 'Pedro Ruiz']

/**
 * Orden de inscripción persistido: las entradas se siembran por id creciente.
 */
export function seedOrderFromEntries(entries) {
  if (!Array.isArray(entries) || entries.length !== 3) {
    throw new Error(`C2 espera 3 inscripciones. Llegaron ${entries?.length ?? 0}.`)
  }

  const ordered = [...entries].sort((left, right) => Number(left.id) - Number(right.id))
  const names = ordered.map((entry) => entry.display_name)

  if (names.some((name) => !name) || new Set(names).size !== 3) {
    throw new Error('Las inscripciones de C2 tienen que ser 3 jugadores distintos.')
  }

  return names
}

/**
 * Plan de una llave de 4 con tres jugadores.
 * El seed 1 recibe el BYE; seeds 2 y 3 disputan la semifinal restante.
 * En cada partido gana el nombre que queda primero en orden español.
 */
export function planFromThreePlayerBracket(seeds) {
  if (!Array.isArray(seeds) || seeds.length !== 3) {
    throw new Error(`C2 espera 3 seeds. Llegaron ${seeds?.length ?? 0}.`)
  }

  if (seeds.some((name) => !name) || new Set(seeds).size !== 3) {
    throw new Error('Los seeds de C2 tienen que ser 3 jugadores distintos.')
  }

  const byeBeneficiary = seeds[0]
  const opponents = [seeds[1], seeds[2]]
  const semifinal = matchPlan(opponents[0], opponents[1])

  return {
    seeds: [...seeds],
    byeBeneficiary,
    opponents,
    semifinal,
    final: matchPlan(byeBeneficiary, semifinal.winner),
    third: semifinal.loser,
  }
}

export function expectedByeClassification(plan) {
  return [
    { display_name: plan.final.winner, position: 1, source: 'final' },
    { display_name: plan.final.loser, position: 2, source: 'final' },
    { display_name: plan.third, position: 3 },
  ]
}
