/**
 * Contrato del frontend E2E (:5174, realm tdm-e2e, API :8081).
 * Vite lo exige al cargar la config. El cliente lo vuelve a exigir
 * antes de crear el HTTP client y antes de Keycloak.
 */

export class FrontendIsolationError extends Error {
  constructor(message) {
    super(message)
    this.name = 'FrontendIsolationError'
  }
}

const E2E_API_URLS = new Set([
  'http://localhost:8081/api/v1',
  'http://127.0.0.1:8081/api/v1',
])

const E2E_PAGE_HOSTS = new Set(['localhost', '127.0.0.1'])

export function readViteEnv(metaEnv) {
  return {
    VITE_KEYCLOAK_URL: metaEnv?.VITE_KEYCLOAK_URL,
    VITE_KEYCLOAK_REALM: metaEnv?.VITE_KEYCLOAK_REALM,
    VITE_KEYCLOAK_CLIENT_ID: metaEnv?.VITE_KEYCLOAK_CLIENT_ID,
    VITE_KEYCLOAK_ON_LOAD: metaEnv?.VITE_KEYCLOAK_ON_LOAD,
    VITE_KEYCLOAK_REDIRECT_URI: metaEnv?.VITE_KEYCLOAK_REDIRECT_URI,
    VITE_API_URL: metaEnv?.VITE_API_URL,
  }
}

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function fail(problems) {
  throw new FrontendIsolationError(
    `Frontend E2E detenido. ${problems.join(' ')} No hay peticiones a la API de desarrollo.`,
  )
}

function bareHttpOrigin(value, port) {
  let url

  try {
    url = new URL(value)
  } catch {
    return false
  }

  return (
    url.protocol === 'http:' &&
    E2E_PAGE_HOSTS.has(url.hostname) &&
    url.port === port &&
    url.pathname === '/' &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash
  )
}

export function assertE2eProcessEnv(env) {
  const problems = []
  const api = text(env?.VITE_API_URL)
  const keycloak = text(env?.VITE_KEYCLOAK_URL)
  const realm = text(env?.VITE_KEYCLOAK_REALM)
  const clientId = text(env?.VITE_KEYCLOAK_CLIENT_ID)
  const onLoad = text(env?.VITE_KEYCLOAK_ON_LOAD)
  const redirect = text(env?.VITE_KEYCLOAK_REDIRECT_URI)

  if (!E2E_API_URLS.has(api)) {
    problems.push(
      `VITE_API_URL tiene que ser http://localhost:8081/api/v1 o http://127.0.0.1:8081/api/v1. Valor efectivo: "${api}".`,
    )
  }

  if (!bareHttpOrigin(keycloak, '8180') || new URL(keycloak).hostname !== 'localhost') {
    problems.push(
      `VITE_KEYCLOAK_URL tiene que ser http://localhost:8180. Valor efectivo: "${keycloak}".`,
    )
  }

  if (realm !== 'tdm-e2e') {
    problems.push(`VITE_KEYCLOAK_REALM tiene que ser tdm-e2e. Valor efectivo: "${realm}".`)
  }

  if (clientId !== 'tdm-frontend') {
    problems.push(
      `VITE_KEYCLOAK_CLIENT_ID tiene que ser tdm-frontend. Valor efectivo: "${clientId}".`,
    )
  }

  if (onLoad !== 'login-required') {
    problems.push(
      `VITE_KEYCLOAK_ON_LOAD tiene que ser login-required. Valor efectivo: "${onLoad}".`,
    )
  }

  if (redirect && !bareHttpOrigin(redirect, '5174')) {
    problems.push(
      'VITE_KEYCLOAK_REDIRECT_URI solo puede ser el origen http://localhost:5174 o http://127.0.0.1:5174.',
    )
  }

  if (problems.length > 0) {
    fail(problems)
  }
}

function assertE2ePage(location, env) {
  if (!location?.hostname) {
    fail(['El frontend E2E solo arranca en el navegador, en el puerto 5174.'])
  }

  const problems = []

  if (location.protocol !== 'http:' || !E2E_PAGE_HOSTS.has(location.hostname) || String(location.port) !== '5174') {
    problems.push(
      `La página tiene que ser http://localhost:5174 o http://127.0.0.1:5174. Origen efectivo: "${location.protocol}//${location.host}".`,
    )
  }

  const redirect = text(env?.VITE_KEYCLOAK_REDIRECT_URI)

  if (redirect && new URL(redirect).origin !== `${location.protocol}//${location.host}`) {
    problems.push('VITE_KEYCLOAK_REDIRECT_URI tiene que ser el origen de esta página.')
  }

  if (problems.length > 0) {
    fail(problems)
  }
}

export function assertClientIsolation({ mode, env, location }) {
  if (mode === 'e2e') {
    assertE2eProcessEnv(env)
    assertE2ePage(location, env)
    return
  }

  if (location && String(location.port) === '5174') {
    throw new FrontendIsolationError(
      'El puerto 5174 solo sirve el frontend E2E. Este proceso está en modo development y no arranca.',
    )
  }
}

export function resolveApiBaseUrl({ mode, env, location, fallback }) {
  assertClientIsolation({ mode, env, location })

  const api = text(env?.VITE_API_URL)

  if (api) {
    return api
  }

  return fallback()
}
