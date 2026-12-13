import assert from 'node:assert/strict'
import test from 'node:test'

import {
  assertAuthorizedApiUrl,
  assertAuthorizedRedirect,
  assertIsolatedIdentityOutput,
  resolveAuthorizedApiUrl,
} from './apiDestination.js'

test('acepta solo la API E2E aislada y su prefijo', () => {
  assert.equal(resolveAuthorizedApiUrl('/tournaments'), 'http://localhost:8081/api/v1/tournaments')
  assert.equal(resolveAuthorizedApiUrl('/api/v1/me'), 'http://localhost:8081/api/v1/me')
  assert.equal(
    assertAuthorizedApiUrl('http://127.0.0.1:8081/api/v1/rankings').origin,
    'http://127.0.0.1:8081',
  )
})

test('rechaza desarrollo, orígenes externos, prefijos ajenos y otros realms', () => {
  assert.throws(() => resolveAuthorizedApiUrl('http://localhost:8080/api/v1/tournaments'))
  assert.throws(() => resolveAuthorizedApiUrl('http://localhost:8081/api/v1/../admin'))
  assert.throws(() => resolveAuthorizedApiUrl('https://example.com/api/v1/tournaments'))
  assert.throws(() => resolveAuthorizedApiUrl('http://localhost:8081/api/other'))
  assert.throws(() => resolveAuthorizedApiUrl('http://localhost:8180/realms/tdm-e2e/protocol/openid-connect/token'))
  assert.throws(() => resolveAuthorizedApiUrl('http://localhost:8180/realms/tdm/protocol/openid-connect/token'))
  assert.throws(() => resolveAuthorizedApiUrl('http://localhost:8081/realms/tdm-e2e'))
  assert.throws(() => resolveAuthorizedApiUrl('/api/v1/%2e%2e/secret'))
  assert.throws(() => resolveAuthorizedApiUrl('tournaments'))
})

test('rechaza redirecciones y no las trata como destino válido', () => {
  assert.throws(() =>
    assertAuthorizedRedirect(302, 'http://localhost:8080/api/v1/tournaments', 'http://localhost:8081/api/v1/tournaments'),
  )
  assert.throws(() =>
    assertAuthorizedRedirect(302, 'https://example.com/api/v1/tournaments', 'http://localhost:8081/api/v1/tournaments'),
  )
  assert.throws(() =>
    assertAuthorizedRedirect(302, '/api/v1/tournaments', 'http://localhost:8081/api/v1/me'),
  )
  assert.doesNotThrow(() => assertAuthorizedRedirect(200, null, 'http://localhost:8081/api/v1/me'))
})

test('la identidad del entorno exige tdm_e2e y el realm tdm-e2e', () => {
  assert.doesNotThrow(() =>
    assertIsolatedIdentityOutput(
      [
        'Base efectiva: tdm_e2e',
        'Usuario efectivo: tdm_e2e@%',
        'Esquemas visibles: information_schema, tdm_e2e',
        'Motor de mesas: desactivado',
        'Issuer: http://localhost:8180/realms/tdm-e2e',
      ].join('\n'),
    ),
  )
  assert.throws(() => assertIsolatedIdentityOutput('Base efectiva: tdm\nUsuario efectivo: tdm_e2e@%\n'))
})
