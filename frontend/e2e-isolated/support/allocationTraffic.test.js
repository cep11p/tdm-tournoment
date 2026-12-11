import assert from 'node:assert/strict'
import test from 'node:test'

import { isAllocationRequest } from './allocationTraffic.js'

test('marca el motor y deja pasar el catálogo de mesas', () => {
  assert.equal(isAllocationRequest('http://localhost:8081/api/v1/tournaments/4/table-allocation'), true)
  assert.equal(isAllocationRequest('http://localhost:8081/api/v1/groups/9/table-status'), true)
  assert.equal(isAllocationRequest('http://localhost:8081/api/v1/groups/9/playing-table'), true)
  assert.equal(isAllocationRequest('http://localhost:8081/api/v1/groups/9/check-in-exception'), true)
  assert.equal(
    isAllocationRequest('http://localhost:8081/api/v1/tournaments/4/playing-tables/2/failure'),
    true,
  )
  assert.equal(isAllocationRequest('http://localhost:8081/api/v1/tournaments/4/playing-tables'), false)
  assert.equal(isAllocationRequest('http://localhost:8081/api/v1/competitions/3/games'), false)
})
