import { KeycloakConfigError, logoutRedirectUri, resolveRedirectUri } from '../auth/redirect'
import { assertClientIsolation, readViteEnv } from './e2eIsolation'
import { resolveBrowserKeycloakUrl } from './keycloakUrl'

const REQUIRED_KEYCLOAK_VARS = [
  ['VITE_KEYCLOAK_URL', 'URL del servidor Keycloak'],
  ['VITE_KEYCLOAK_REALM', 'Realm de Keycloak'],
  ['VITE_KEYCLOAK_CLIENT_ID', 'Client ID del frontend'],
]

const VALID_ON_LOAD_VALUES = new Set(['login-required', 'check-sso'])

export { KeycloakConfigError }

function readEnv(name) {
  const value = import.meta.env[name]

  if (typeof value !== 'string') {
    return ''
  }

  return value.trim()
}

function currentPageHref() {
  if (typeof window === 'undefined' || !window.location?.href) {
    throw new KeycloakConfigError(
      'No se pudo resolver la redirect URI de Keycloak. Accedé desde un navegador.',
    )
  }

  return window.location.href
}

export function resolveKeycloakRedirectUri() {
  return resolveRedirectUri(currentPageHref(), readEnv('VITE_KEYCLOAK_REDIRECT_URI'))
}

export function resolveKeycloakLogoutUri() {
  return logoutRedirectUri(currentPageHref())
}

export function getKeycloakConfig() {
  assertClientIsolation({
    mode: import.meta.env.MODE,
    env: readViteEnv(import.meta.env),
    location: typeof window === 'undefined' ? null : window.location,
  })

  const missing = []

  for (const [name, label] of REQUIRED_KEYCLOAK_VARS) {
    if (!readEnv(name)) {
      missing.push(`${name} (${label})`)
    }
  }

  if (missing.length > 0) {
    throw new KeycloakConfigError(
      `Faltan variables de entorno de Keycloak: ${missing.join(', ')}. Revisá frontend/.env.example.`,
    )
  }

  const onLoad = readEnv('VITE_KEYCLOAK_ON_LOAD') || 'login-required'

  if (!VALID_ON_LOAD_VALUES.has(onLoad)) {
    throw new KeycloakConfigError(
      `VITE_KEYCLOAK_ON_LOAD debe ser "login-required" o "check-sso". Valor actual: "${onLoad}".`,
    )
  }

  const redirectUri = resolveKeycloakRedirectUri()

  return {
    url: resolveBrowserKeycloakUrl(
      readEnv('VITE_KEYCLOAK_URL'),
      typeof window === 'undefined' ? null : window.location,
      import.meta.env,
    ),
    realm: readEnv('VITE_KEYCLOAK_REALM'),
    clientId: readEnv('VITE_KEYCLOAK_CLIENT_ID'),
    redirectUri,
    silentCheckSsoRedirectUri: readEnv('VITE_KEYCLOAK_SILENT_CHECK_SSO_REDIRECT_URI') || undefined,
    onLoad,
  }
}
