import { compareNames, originLabel } from './groupRanking.js'

/** Cuatro equipos de 4 integrantes. El orden define el plantel de cada partido. */
export const TEAMS = [
  { name: 'Andes', members: ['Carlos Perez', 'Juan Gomez', 'Pedro Ruiz', 'Marcos Diaz'] },
  { name: 'Norte', members: ['Luis Lopez', 'Martin Castro', 'Diego Silva', 'Nicolas Torres'] },
  { name: 'Oeste', members: ['Pablo Romero', 'Andres Vega', 'Javier Soto', 'Tomas Herrera'] },
  { name: 'Sur', members: ['Hernan Molina', 'Felipe Rios', 'Sergio Aguilar', 'Bruno Medina'] },
]

const NICKNAMES = {
  'Carlos Perez': 'demo-carlos-perez',
  'Juan Gomez': 'demo-juan-gomez',
  'Pedro Ruiz': 'demo-pedro-ruiz',
  'Marcos Diaz': 'demo-marcos-diaz',
  'Luis Lopez': 'demo-luis-lopez',
  'Martin Castro': 'demo-martin-castro',
  'Diego Silva': 'demo-diego-silva',
  'Nicolas Torres': 'demo-nicolas-torres',
  'Pablo Romero': 'demo-pablo-romero',
  'Andres Vega': 'demo-andres-vega',
  'Javier Soto': 'demo-javier-soto',
  'Tomas Herrera': 'demo-tomas-herrera',
  'Hernan Molina': 'demo-hernan-molina',
  'Felipe Rios': 'demo-felipe-rios',
  'Sergio Aguilar': 'demo-sergio-aguilar',
  'Bruno Medina': 'demo-bruno-medina',
}

export const TEAM_NAMES = TEAMS.map((team) => team.name)
export const PLAYERS = TEAMS.flatMap((team) => team.members)
export const CHAMPION = 'Andes'

export const SLOT_MODALITIES = {
  1: 'singles',
  2: 'singles',
  3: 'doubles',
  4: 'singles',
  5: 'singles',
}

const LINEUP_INDEXES = {
  1: [0],
  2: [1],
  3: [0, 2],
  4: [3],
  5: [2],
}

export function teamByName(name) {
  const team = TEAMS.find((item) => item.name === name)

  if (!team) {
    throw new Error(`El equipo ${name ?? '-'} no está en S4.`)
  }

  return team
}

export function playerOptionLabel(playerName) {
  const nickname = NICKNAMES[playerName]

  if (!nickname) {
    throw new Error(`El jugador ${playerName ?? '-'} no está en S4.`)
  }

  return `${playerName} (${nickname})`
}

export function lineupFor(teamName, slot) {
  const indexes = LINEUP_INDEXES[slot]

  if (!indexes) {
    throw new Error(`El partido ${slot ?? '-'} no pertenece a Copa 5.`)
  }

  return indexes.map((index) => teamByName(teamName).members[index])
}

export function betterTeamByName(left, right) {
  if (!left || !right || left === right) {
    throw new Error(`El enfrentamiento ${left ?? '-'} vs ${right ?? '-'} no tiene dos equipos.`)
  }

  teamByName(left)
  teamByName(right)

  return compareNames(left, right) <= 0 ? left : right
}

/**
 * 1.º y 2.º por nombre visible del equipo. No usa el sorteo ni el orden de la tabla.
 */
export function rankGroup(names) {
  if (!Array.isArray(names) || names.length !== 2) {
    throw new Error(`Un grupo de S4 tiene 2 equipos. Llegaron ${names?.length ?? 0}.`)
  }

  if (new Set(names).size !== 2) {
    throw new Error('Un grupo de S4 tiene 2 equipos distintos.')
  }

  for (const name of names) {
    teamByName(name)
  }

  const ranked = [...names].sort(compareNames)

  return {
    first: ranked[0],
    second: ranked[1],
    names: ranked,
  }
}

/**
 * Llave de 2 grupos × 1 clasificado. La final enfrenta a los primeros de cada grupo.
 * Gana el nombre de equipo que queda primero en orden español.
 */
export function planFromGroups(groupANames, groupBNames) {
  const groupA = rankGroup(groupANames)
  const groupB = rankGroup(groupBNames)
  const seen = [...groupA.names, ...groupB.names]

  if (new Set(seen).size !== 4) {
    throw new Error('Los grupos de S4 tienen que cubrir 4 equipos distintos.')
  }

  const winner = betterTeamByName(groupA.first, groupB.first)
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

export function expectedOrigins(plan) {
  return [
    {
      display_name: plan.final.winner,
      group_name: plan.final.origins[plan.final.winner].endsWith('Grupo A') ? 'Grupo A' : 'Grupo B',
      group_position: 1,
    },
    {
      display_name: plan.final.loser,
      group_name: plan.final.origins[plan.final.loser].endsWith('Grupo A') ? 'Grupo A' : 'Grupo B',
      group_position: 1,
    },
  ].sort((left, right) => compareNames(left.display_name, right.display_name))
}
