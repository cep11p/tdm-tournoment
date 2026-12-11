import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { BUSY_LEASE_SECONDS, HEARTBEAT_TTL_SECONDS, heartbeatLive } from './protocol.js'

const now = 1_000_000

test('un heartbeat reciente está vigente', () => {
  assert.equal(heartbeatLive({ at: now, busyUntil: 0 }, now), true)
  assert.equal(heartbeatLive({ at: now - HEARTBEAT_TTL_SECONDS, busyUntil: 0 }, now), true)
})

test('un heartbeat vencido no está vigente', () => {
  assert.equal(heartbeatLive(null, now), false)
  assert.equal(heartbeatLive({ at: now - HEARTBEAT_TTL_SECONDS - 1, busyUntil: 0 }, now), false)
  assert.equal(heartbeatLive({ at: 0, busyUntil: 0 }, now), false)
})

test('el plazo de un reset mantiene vigente el heartbeat', () => {
  assert.equal(heartbeatLive({ at: now - 100, busyUntil: now + 1 }, now), true)
  assert.equal(heartbeatLive({ at: now - 100, busyUntil: now }, now), false)
})

test('los plazos coinciden con el supervisor PHP', () => {
  const php = readFileSync(
    new URL('../../../backend/tests/E2e/Support/E2eSuiteRun.php', import.meta.url),
    'utf8',
  )

  assert.match(php, new RegExp(`HEARTBEAT_TTL_SECONDS = ${HEARTBEAT_TTL_SECONDS};`))
  assert.match(php, new RegExp(`BUSY_LEASE_SECONDS = ${BUSY_LEASE_SECONDS};`))
})
