import assert from 'node:assert/strict'
import test from 'node:test'

import { EXPECTED_ROLE_PERMISSIONS, assertRoleProfile } from './roleProfile.js'

function profile(role, overrides = {}) {
  const identity = {
    admin: { name: 'Admin TDM', email: 'admin@tdm.local' },
    organizer: { name: 'Organizer TDM', email: 'organizer@tdm.local' },
    scorekeeper: { name: 'Scorekeeper TDM', email: 'scorekeeper@tdm.local' },
    player: { name: 'Player TDM', email: 'player@tdm.local' },
  }[role]

  return {
    ...identity,
    roles: [role, 'offline_access', 'uma_authorization'],
    permissions: [...EXPECTED_ROLE_PERMISSIONS[role]].reverse(),
    capabilities: { table_allocation_enabled: false },
    ...overrides,
  }
}

test('acepta el perfil esperado y roles internos de Keycloak', () => {
  for (const role of ['admin', 'organizer', 'scorekeeper', 'player']) {
    assert.equal(assertRoleProfile(profile(role), role).email, profile(role).email)
  }
})

test('rechaza permisos distintos de la expectativa independiente', () => {
  assert.throws(() =>
    assertRoleProfile(
      profile('player', { permissions: [...EXPECTED_ROLE_PERMISSIONS.player, 'tournaments.manage'] }),
      'player',
    ),
  )
  assert.throws(() =>
    assertRoleProfile(profile('organizer', { permissions: EXPECTED_ROLE_PERMISSIONS.organizer.slice(1) }), 'organizer'),
  )
})

test('rechaza otro rol de aplicación y la asignación de mesas activa', () => {
  assert.throws(() => assertRoleProfile(profile('player', { roles: ['player', 'admin'] }), 'player'))
  assert.throws(() =>
    assertRoleProfile(profile('admin', { capabilities: { table_allocation_enabled: true } }), 'admin'),
  )
  assert.throws(() => assertRoleProfile(profile('admin', { name: 'Otro' }), 'admin'))
})
