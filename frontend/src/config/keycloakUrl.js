/**
 * En localhost el navegador habla directo con Keycloak.
 * En desarrollo HTTP, una IP privada de la LAN usa el origen de la página
 * y Vite reenvía /realms y /resources. Producción y E2E conservan
 * VITE_KEYCLOAK_URL.
 */

const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
const PRIVATE_LAN_HOST = new RegExp(
  `^(?:10(?:\\.${OCTET}){3}|192\\.168(?:\\.${OCTET}){2}|172\\.(?:1[6-9]|2\\d|3[01])(?:\\.${OCTET}){2})$`,
)

export function isPrivateLanHostname(hostname) {
  return typeof hostname === 'string' && PRIVATE_LAN_HOST.test(hostname)
}

export function resolveBrowserKeycloakUrl(configuredUrl, location, env = import.meta.env) {
  const configured = typeof configuredUrl === 'string' ? configuredUrl.trim() : ''

  if (env?.DEV !== true || env?.MODE === 'e2e' || env?.MODE === 'production') {
    return configured
  }

  if (location?.protocol !== 'http:' || String(location?.port) !== '5173') {
    return configured
  }

  if (!isPrivateLanHostname(location?.hostname)) {
    return configured
  }

  return location.origin || configured
}
