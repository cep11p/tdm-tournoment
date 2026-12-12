import assert from 'node:assert/strict'
import test from 'node:test'

import {
  closePathForTournament,
  isExpectedCloseConsole,
  matchArmedCloseRejection,
  matchScopedExpectedHttp,
  tournamentIdFromClosePath,
} from './expectedHttp.js'

const rule = {
  method: 'POST',
  status: 422,
  path: '/api/v1/tournaments/17/close',
  tournamentId: 17,
  attempt: 2,
  consumed: false,
}

test('el endpoint de cierre incluye la identidad del torneo', () => {
  assert.equal(closePathForTournament(17), '/api/v1/tournaments/17/close')
  assert.equal(tournamentIdFromClosePath('/api/v1/tournaments/17/close'), 17)
  assert.equal(tournamentIdFromClosePath('/api/v1/tournaments/17'), null)
  assert.equal(tournamentIdFromClosePath('/api/v1/competitions/17/close'), null)
})

test('la excepción de cierre exige método, endpoint, torneo, código e intento', () => {
  assert.equal(
    matchScopedExpectedHttp(rule, {
      method: 'POST',
      status: 422,
      path: '/api/v1/tournaments/17/close',
      tournamentId: 17,
      attempt: 2,
    }),
    true,
  )
  assert.equal(
    matchScopedExpectedHttp(rule, {
      method: 'GET',
      status: 422,
      path: '/api/v1/tournaments/17/close',
      tournamentId: 17,
      attempt: 2,
    }),
    false,
  )
  assert.equal(
    matchScopedExpectedHttp(rule, {
      method: 'POST',
      status: 422,
      path: '/api/v1/tournaments/18/close',
      tournamentId: 18,
      attempt: 2,
    }),
    false,
  )
  assert.equal(
    matchScopedExpectedHttp(rule, {
      method: 'POST',
      status: 404,
      path: '/api/v1/tournaments/17/close',
      tournamentId: 17,
      attempt: 2,
    }),
    false,
  )
  assert.equal(
    matchScopedExpectedHttp(rule, {
      method: 'POST',
      status: 422,
      path: '/api/v1/tournaments/17/close',
      tournamentId: 17,
      attempt: 1,
    }),
    false,
  )
})

test('un 422 de otro torneo o ya consumido no queda silenciado', () => {
  assert.equal(
    matchArmedCloseRejection(rule, {
      method: 'POST',
      status: 422,
      path: '/api/v1/tournaments/17/close',
    }),
    true,
  )
  assert.equal(
    matchArmedCloseRejection(rule, {
      method: 'POST',
      status: 422,
      path: '/api/v1/tournaments/99/close',
    }),
    false,
  )
  assert.equal(
    matchArmedCloseRejection({ ...rule, consumed: true }, {
      method: 'POST',
      status: 422,
      path: '/api/v1/tournaments/17/close',
    }),
    false,
  )
  assert.equal(
    matchArmedCloseRejection(null, {
      method: 'POST',
      status: 422,
      path: '/api/v1/tournaments/17/close',
    }),
    false,
  )
})

test('el aviso de consola del 422 solo cubre el endpoint armado', () => {
  assert.equal(isExpectedCloseConsole(rule, 422, 'http://localhost:8081/api/v1/tournaments/17/close'), true)
  assert.equal(isExpectedCloseConsole(rule, 422, 'http://localhost:8081/api/v1/tournaments/18/close'), false)
  assert.equal(isExpectedCloseConsole(rule, 404, 'http://localhost:8081/api/v1/tournaments/17/close'), false)
  assert.equal(isExpectedCloseConsole(null, 422, 'http://localhost:8081/api/v1/tournaments/17/close'), false)
})
