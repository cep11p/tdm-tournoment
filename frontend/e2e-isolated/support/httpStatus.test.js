import assert from 'node:assert/strict'
import test from 'node:test'

import { assertExpectedStatus } from './httpStatus.js'

test('acepta el código declarado', () => {
  assert.equal(assertExpectedStatus(403, 403), 403)
  assert.equal(assertExpectedStatus(401, 401), 401)
  assert.equal(assertExpectedStatus(201, 201), 201)
})

test('un 401 o 403 inesperado falla', () => {
  assert.throws(() => assertExpectedStatus(403, 200))
  assert.throws(() => assertExpectedStatus(401, 403))
})

test('un 404 o 422 no se acepta como autorización', () => {
  assert.throws(() => assertExpectedStatus(404, 403), /no demuestra autorización/)
  assert.throws(() => assertExpectedStatus(422, 401), /no demuestra autorización/)
})
