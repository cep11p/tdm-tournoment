/** Plazos de la suite aislada. Sin slowMo se conservan los valores actuales. */
export const BASE_TEST_TIMEOUT_MS = 360_000
export const BASE_GLOBAL_TIMEOUT_MS = 900_000

const SLOW_MO_ACTION_BUDGET = 400
const SLOW_MO_SUITE_BUDGET = 6

export function readSlowMo(raw) {
  if (raw === undefined || raw === null || raw === '' || raw === '0') {
    return 0
  }

  if (!/^[1-9][0-9]*$/.test(String(raw))) {
    return 0
  }

  const value = Number(raw)

  if (value < 1 || value > 1000) {
    return 0
  }

  return value
}

export function isolatedTimeouts(slowMo = 0) {
  const delay = Number.isInteger(slowMo) && slowMo > 0 ? slowMo : 0

  if (delay === 0) {
    return {
      timeout: BASE_TEST_TIMEOUT_MS,
      globalTimeout: BASE_GLOBAL_TIMEOUT_MS,
    }
  }

  const extra = delay * SLOW_MO_ACTION_BUDGET

  return {
    timeout: BASE_TEST_TIMEOUT_MS + extra,
    globalTimeout: BASE_GLOBAL_TIMEOUT_MS + extra * SLOW_MO_SUITE_BUDGET,
  }
}
