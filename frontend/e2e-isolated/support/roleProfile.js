import { APPLICATION_ROLES } from './env.js'

/**
 * Expectativas independientes de la respuesta de /me.
 * Copian el mapa de roles de la aplicación, no el perfil recibido.
 */
export const EXPECTED_ROLE_IDENTITY = {
  admin: { name: 'Admin TDM', email: 'admin@tdm.local' },
  organizer: { name: 'Organizer TDM', email: 'organizer@tdm.local' },
  scorekeeper: { name: 'Scorekeeper TDM', email: 'scorekeeper@tdm.local' },
  player: { name: 'Player TDM', email: 'player@tdm.local' },
}

const VIEW_PERMISSIONS = [
  'tournaments.view',
  'competitions.view',
  'players.view',
  'registrations.view',
  'groups.view',
  'standings.view',
  'matches.view',
  'brackets.view',
  'catalog.view',
]

const ORGANIZER_PERMISSIONS = [
  ...VIEW_PERMISSIONS,
  'tournaments.manage',
  'competitions.manage',
  'players.manage',
  'registrations.manage',
  'groups.manage',
  'groups.regenerate',
  'matches.create',
  'matches.delete',
  'matches.record_result',
  'brackets.manage',
  'brackets.advance_round',
]

const ADMIN_PERMISSIONS = [
  ...ORGANIZER_PERMISSIONS,
  'matches.correct_result',
  'catalog.manage',
  'rankings.manage',
  'ratings.manage',
  'audit.view',
  'users.manage',
]

export const EXPECTED_ROLE_PERMISSIONS = {
  admin: ADMIN_PERMISSIONS,
  organizer: ORGANIZER_PERMISSIONS,
  scorekeeper: [...VIEW_PERMISSIONS, 'matches.record_result'],
  player: [...VIEW_PERMISSIONS],
}

function sortedUnique(values) {
  return [...new Set(values)].sort()
}

export function assertRoleProfile(profile, role) {
  const identity = EXPECTED_ROLE_IDENTITY[role]
  const expectedPermissions = EXPECTED_ROLE_PERMISSIONS[role]

  if (!identity || !expectedPermissions) {
    throw new Error(`No hay expectativa de perfil para el rol ${role ?? '-'}.`)
  }

  if (!profile || typeof profile !== 'object') {
    throw new Error('El perfil autenticado no es un objeto.')
  }

  if (profile.name !== identity.name || profile.email !== identity.email) {
    throw new Error(`La identidad autenticada no corresponde al rol ${role}.`)
  }

  if (!Array.isArray(profile.roles) || !profile.roles.includes(role)) {
    throw new Error(`El perfil no incluye el rol de aplicación ${role}.`)
  }

  const applicationRoles = profile.roles.filter((item) => APPLICATION_ROLES.includes(item))

  if (applicationRoles.length !== 1 || applicationRoles[0] !== role) {
    throw new Error(`El perfil incluye roles de aplicación distintos de ${role}.`)
  }

  if (!Array.isArray(profile.permissions)) {
    throw new Error('El perfil no trae permisos.')
  }

  const actual = sortedUnique(profile.permissions)
  const expected = sortedUnique(expectedPermissions)

  if (actual.length !== expected.length || actual.some((permission, index) => permission !== expected[index])) {
    throw new Error(`Los permisos de ${role} no coinciden con la expectativa.`)
  }

  if (profile.capabilities?.table_allocation_enabled !== false) {
    throw new Error('GET /me no confirmó table_allocation_enabled=false.')
  }

  return profile
}
