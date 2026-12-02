/**
 * Capacidades del sistema que llegan en GET /api/v1/me.
 * No son permisos y no se guardan en otro lado: el store de auth
 * copia `profile.capabilities` y el resto consulta estas funciones.
 *
 * `unknown` es perfil ausente, error de /me o campo faltante.
 * No es lo mismo que `disabled` (el perfil cargó y el booleano es false).
 */

export function readTableAllocationCapability(capabilities) {
  const value = capabilities?.table_allocation_enabled

  if (value === true) {
    return 'enabled'
  }

  if (value === false) {
    return 'disabled'
  }

  return 'unknown'
}

export function capabilitiesFromProfile(profile) {
  const value = profile?.capabilities?.table_allocation_enabled

  if (typeof value !== 'boolean') {
    return null
  }

  return { table_allocation_enabled: value }
}

export function isTableAllocationEnabled(capabilities) {
  return readTableAllocationCapability(capabilities) === 'enabled'
}

/**
 * La asignación solo se usa con la capacidad en true y el permiso.
 * Cualquier otro estado la deja apagada.
 */
export function canUseTableAllocation({ capability, hasPermission }) {
  return capability === 'enabled' && hasPermission === true
}

export function shouldStartTableAllocationPolling(capability) {
  return capability === 'enabled'
}

/**
 * Decisión de la ruta «Mesas en juego» una vez que la navegación pregunta.
 * `wait` mientras /me sigue en curso: no redirigir todavía.
 * `defer` si la sesión no tiene un perfil usable: no tratar el error como módulo apagado.
 * `forbidden` conserva el permiso, también si la capacidad está apagada.
 * `redirect-tournament` cuando el perfil cargó y la capacidad no es true.
 */
export function tableAllocationRouteAccess({
  isLoadingProfile = false,
  hasProfile = false,
  hasPermission = false,
  hasProfileError = false,
  capability = 'unknown',
} = {}) {
  if (isLoadingProfile) {
    return 'wait'
  }

  if (!hasPermission) {
    return 'forbidden'
  }

  if (hasProfileError || !hasProfile) {
    return 'defer'
  }

  if (capability !== 'enabled') {
    return 'redirect-tournament'
  }

  return 'allow'
}
