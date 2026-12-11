import assert from 'node:assert/strict'
import test from 'node:test'

import { forbiddenTarget } from './targets.js'

test('rechaza la API, el frontend y el realm de desarrollo', () => {
  assert.equal(forbiddenTarget('http://localhost:8080/api/v1/tournaments'), true)
  assert.equal(forbiddenTarget('http://127.0.0.1:8080/api/v1/me'), true)
  assert.equal(forbiddenTarget('http://localhost:5173/'), true)
  assert.equal(forbiddenTarget('http://127.0.0.1:5173/tournaments'), true)
  assert.equal(forbiddenTarget('http://localhost:8180/realms/tdm/protocol/openid-connect/auth'), true)
  assert.equal(forbiddenTarget('http://localhost:8180/realms/tdm'), true)
  assert.equal(forbiddenTarget('http://localhost:8180/realms/tdm?scope=openid'), true)
})

test('permite el stack aislado', () => {
  assert.equal(forbiddenTarget('http://localhost:8081/api/v1/tournaments'), false)
  assert.equal(forbiddenTarget('http://127.0.0.1:8081/api/v1/me'), false)
  assert.equal(forbiddenTarget('http://localhost:5174/'), false)
  assert.equal(forbiddenTarget('http://127.0.0.1:5174/tournaments'), false)
  assert.equal(forbiddenTarget('http://localhost:8180/realms/tdm-e2e/protocol/openid-connect/auth'), false)
  assert.equal(forbiddenTarget('http://localhost:8180/realms/tdm-e2e'), false)
  assert.equal(forbiddenTarget('http://localhost:8180/resources/foo.js'), false)
})
