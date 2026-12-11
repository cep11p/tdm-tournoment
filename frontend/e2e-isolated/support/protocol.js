/**
 * Plazos del supervisor. Tienen que coincidir con E2eSuiteRun.
 * Un heartbeat fresco no alcanza: el lock tiene que ser de esa conexión.
 */
export const HEARTBEAT_TTL_SECONDS = 8

export const BUSY_LEASE_SECONDS = 300

export function heartbeatLive(heartbeat, nowSeconds = Date.now() / 1000) {
  if (!heartbeat) {
    return false
  }

  if (Number(heartbeat.busyUntil) > nowSeconds) {
    return true
  }

  const at = Number(heartbeat.at)

  return Number.isFinite(at) && at > 0 && nowSeconds - at <= HEARTBEAT_TTL_SECONDS
}
