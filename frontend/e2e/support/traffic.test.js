import assert from 'node:assert/strict'
import test from 'node:test'

import { isAllocationApiPath } from './traffic.js'

test('distingue el motor de asignación del catálogo de mesas', () => {
  assert.equal(isAllocationApiPath('/api/v1/tournaments/4/playing-tables'), false)
  assert.equal(isAllocationApiPath('/api/v1/tournaments/4/playing-tables/8'), false)
  assert.equal(isAllocationApiPath('/api/v1/tournaments/4/table-allocation'), true)
  assert.equal(isAllocationApiPath('/api/v1/tournaments/4/table-allocation/pause'), true)
  assert.equal(isAllocationApiPath('/api/v1/tournaments/4/table-allocation/resume'), true)
  assert.equal(isAllocationApiPath('/api/v1/tournaments/4/table-allocation/recalculate'), true)
  assert.equal(isAllocationApiPath('/api/v1/groups/3/table-status'), true)
  assert.equal(isAllocationApiPath('/api/v1/groups/3/playing-table'), true)
  assert.equal(isAllocationApiPath('/api/v1/groups/3/check-in-exception'), true)
  assert.equal(isAllocationApiPath('/api/v1/tournaments/4/playing-tables/8/failure'), true)
  assert.equal(isAllocationApiPath('/api/v1/groups/3/players'), false)
  assert.equal(isAllocationApiPath('/api/v1/me'), false)
})
