import assert from 'node:assert/strict'
import test from 'node:test'

import { assertCredentialsForRoles, credentialsFor, organizerCredentials } from './env.js'

const env = {
  E2E_ORGANIZER_USERNAME: 'organizer',
  E2E_ORGANIZER_PASSWORD: 'organizer-secret',
  E2E_ADMIN_USERNAME: 'admin',
  E2E_ADMIN_PASSWORD: 'admin-secret',
  E2E_SCOREKEEPER_USERNAME: 'scorekeeper',
  E2E_SCOREKEEPER_PASSWORD: 'scorekeeper-secret',
  E2E_PLAYER_USERNAME: 'player',
  E2E_PLAYER_PASSWORD: 'player-secret',
}

test('resuelve las credenciales del rol pedido', () => {
  assert.deepEqual(credentialsFor('admin', env), { username: 'admin', password: 'admin-secret' })
  assert.deepEqual(credentialsFor('scorekeeper', env), {
    username: 'scorekeeper',
    password: 'scorekeeper-secret',
  })
  assert.deepEqual(credentialsFor('player', env), { username: 'player', password: 'player-secret' })
  assert.deepEqual(credentialsFor('organizer', env), {
    username: 'organizer',
    password: 'organizer-secret',
  })
})

test('el organizador sigue leyendo solo sus credenciales', () => {
  const previousUser = process.env.E2E_ORGANIZER_USERNAME
  const previousPassword = process.env.E2E_ORGANIZER_PASSWORD
  process.env.E2E_ORGANIZER_USERNAME = 'organizer'
  process.env.E2E_ORGANIZER_PASSWORD = 'organizer-secret'

  try {
    assert.deepEqual(organizerCredentials(), { username: 'organizer', password: 'organizer-secret' })
  } finally {
    if (previousUser === undefined) {
      delete process.env.E2E_ORGANIZER_USERNAME
    } else {
      process.env.E2E_ORGANIZER_USERNAME = previousUser
    }

    if (previousPassword === undefined) {
      delete process.env.E2E_ORGANIZER_PASSWORD
    } else {
      process.env.E2E_ORGANIZER_PASSWORD = previousPassword
    }
  }
})

test('no exige los cuatro roles cuando el escenario solo usa organizer', () => {
  assert.doesNotThrow(() =>
    assertCredentialsForRoles(['organizer'], {
      E2E_ORGANIZER_USERNAME: 'organizer',
      E2E_ORGANIZER_PASSWORD: 'organizer-secret',
    }),
  )
})

test('falla si falta la credencial del rol seleccionado', () => {
  assert.throws(() => credentialsFor('admin', { E2E_ORGANIZER_USERNAME: 'organizer', E2E_ORGANIZER_PASSWORD: 'x' }))
  assert.throws(() => credentialsFor('referee', env))
})
