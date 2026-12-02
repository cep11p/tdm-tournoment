import { test } from '@playwright/test'

/**
 * `E2E_EXPECT_TABLE_ALLOCATION=true|false` exige que GET /me coincida.
 * Sin la variable, el escenario del otro modo se omite.
 */
export function expectedTableAllocation() {
  const raw = process.env.E2E_EXPECT_TABLE_ALLOCATION

  if (raw == null || raw === '') {
    return null
  }

  if (raw === 'true') {
    return true
  }

  if (raw === 'false') {
    return false
  }

  throw new Error('E2E_EXPECT_TABLE_ALLOCATION debe ser true o false.')
}

export function requireCapability(profile, needed) {
  const actual = profile?.capabilities?.table_allocation_enabled
  const expected = expectedTableAllocation()

  test.info().annotations.push({
    type: 'capacidad',
    description: `table_allocation_enabled=${String(actual)}`,
  })

  if (expected !== null && actual !== expected) {
    throw new Error(
      `E2E_EXPECT_TABLE_ALLOCATION=${expected} pero /me devolvió ${JSON.stringify(actual)}.`,
    )
  }

  if (actual !== needed) {
    test.info().annotations.push({
      type: 'modo',
      description: `escenario con el módulo ${needed ? 'habilitado' : 'deshabilitado'}`,
    })
    test.skip(
      true,
      `Escenario con el módulo ${needed ? 'habilitado' : 'deshabilitado'}. Capacidad efectiva: ${String(actual)}.`,
    )
  }
}
