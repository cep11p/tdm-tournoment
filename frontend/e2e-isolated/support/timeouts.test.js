import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BASE_GLOBAL_TIMEOUT_MS,
  BASE_TEST_TIMEOUT_MS,
  isolatedTimeouts,
  readSlowMo,
} from './timeouts.js'

test('sin slowMo conserva los plazos actuales', () => {
  assert.deepEqual(isolatedTimeouts(0), {
    timeout: BASE_TEST_TIMEOUT_MS,
    globalTimeout: BASE_GLOBAL_TIMEOUT_MS,
  })
  assert.equal(BASE_TEST_TIMEOUT_MS, 360_000)
  assert.equal(BASE_GLOBAL_TIMEOUT_MS, 900_000)
})

test('con slowMo amplía los plazos y los deja finitos', () => {
  const at300 = isolatedTimeouts(300)
  const at1000 = isolatedTimeouts(1000)

  assert.equal(at300.timeout, 360_000 + 300 * 400)
  assert.equal(at300.globalTimeout, 900_000 + 300 * 400 * 6)
  assert.equal(at1000.timeout, 360_000 + 1000 * 400)
  assert.equal(at1000.globalTimeout, 900_000 + 1000 * 400 * 6)
  assert.ok(at1000.timeout < at1000.globalTimeout)
  assert.ok(Number.isFinite(at1000.timeout))
  assert.ok(Number.isFinite(at1000.globalTimeout))
})

test('readSlowMo ignora valores heredados inválidos', () => {
  assert.equal(readSlowMo(undefined), 0)
  assert.equal(readSlowMo(''), 0)
  assert.equal(readSlowMo('0'), 0)
  assert.equal(readSlowMo('300'), 300)
  assert.equal(readSlowMo('1000'), 1000)
  assert.equal(readSlowMo('1001'), 0)
  assert.equal(readSlowMo('30.5'), 0)
  assert.equal(readSlowMo('abc'), 0)
})
