import assert from 'node:assert/strict'
import test from 'node:test'

import { assertUnchanged, comparableSnapshot } from './persistence.js'

test('la comparación de persistencia detecta un cambio funcional', () => {
  const before = { name: 'Torneo Demo TDM', status: 'in_progress', updated_at: '2026-12-12T10:00:00Z' }
  assert.doesNotThrow(() => assertUnchanged(before, { ...before }, 'el torneo'))
  assert.throws(() => assertUnchanged(before, { ...before, name: 'Otro' }, 'el torneo'))
  assert.throws(() =>
    assertUnchanged(before, { ...before, updated_at: '2026-12-12T11:00:00Z' }, 'el torneo'),
  )
  assert.deepEqual(comparableSnapshot(before), before)
})
