import { forbiddenTarget } from './targets.js'

export const ISOLATED_API_ORIGINS = new Set(['http://localhost:8081', 'http://127.0.0.1:8081'])

export const ISOLATED_API_PREFIX = '/api/v1'

const IDENTITY_LINES = [
  'Base efectiva: tdm_e2e',
  'Motor de mesas: desactivado',
  'Issuer: http://localhost:8180/realms/tdm-e2e',
]

function fail(message) {
  throw new Error(message)
}

function decodedPath(pathname) {
  try {
    return decodeURIComponent(pathname)
  } catch {
    fail('La ruta de la API no se puede decodificar.')
  }
}

export function assertAuthorizedApiUrl(input) {
  let url

  try {
    url = input instanceof URL ? input : new URL(String(input))
  } catch {
    fail('El destino HTTP no es una URL válida.')
  }

  if (forbiddenTarget(url.toString())) {
    fail('El destino HTTP apunta al entorno de desarrollo.')
  }

  if (url.protocol !== 'http:' || !ISOLATED_API_ORIGINS.has(url.origin)) {
    fail('El destino HTTP no es la API E2E aislada.')
  }

  if (url.username || url.password) {
    fail('El destino HTTP no puede incluir credenciales.')
  }

  const pathname = decodedPath(url.pathname)

  if (pathname.includes('..') || pathname.includes('\\') || pathname.includes('/realms/')) {
    fail('La ruta escapa del prefijo autorizado de la API E2E.')
  }

  if (pathname !== ISOLATED_API_PREFIX && !pathname.startsWith(`${ISOLATED_API_PREFIX}/`)) {
    fail('La ruta queda fuera del prefijo autorizado de la API E2E.')
  }

  if (url.pathname.includes('%2e') || url.pathname.includes('%2E') || url.pathname.includes('%2f') || url.pathname.includes('%2F')) {
    fail('La ruta escapa del prefijo autorizado de la API E2E.')
  }

  return url
}

export function resolveAuthorizedApiUrl(pathOrUrl) {
  if (typeof pathOrUrl !== 'string' || pathOrUrl.trim() === '') {
    fail('Falta la ruta de la API E2E.')
  }

  const value = pathOrUrl.trim()

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value) || value.startsWith('//')) {
    return assertAuthorizedApiUrl(value).toString()
  }

  if (!value.startsWith('/')) {
    fail('La ruta de la API E2E tiene que ser relativa o una URL autorizada.')
  }

  const path = value.startsWith(`${ISOLATED_API_PREFIX}/`) || value === ISOLATED_API_PREFIX
    ? value
    : `${ISOLATED_API_PREFIX}${value}`

  return assertAuthorizedApiUrl(new URL(path, 'http://localhost:8081')).toString()
}

export function assertAuthorizedRedirect(status, location, requestUrl) {
  if (![301, 302, 303, 307, 308].includes(status)) {
    return
  }

  if (!location) {
    fail('La API E2E respondió una redirección sin destino.')
  }

  let next

  try {
    next = new URL(location, requestUrl)
  } catch {
    fail('La redirección de la API E2E no es una URL válida.')
  }

  assertAuthorizedApiUrl(next)
  fail('La API E2E no debe redirigir las solicitudes directas.')
}

export function assertIsolatedIdentityOutput(stdout) {
  const text = String(stdout ?? '')

  for (const line of IDENTITY_LINES) {
    if (!text.includes(line)) {
      fail(`La identidad E2E no cierra: falta "${line}".`)
    }
  }

  if (!text.includes('Usuario efectivo: tdm_e2e@')) {
    fail('La identidad E2E no cierra: el usuario no es tdm_e2e.')
  }

  if (text.includes('Esquemas visibles:') && /\btdm\b/.test(text.split('Esquemas visibles:')[1]?.split('\n')[0] ?? '')) {
    const schemas = text.split('Esquemas visibles:')[1].split('\n')[0]
    const names = schemas.split(',').map((item) => item.trim())

    if (names.includes('tdm') || names.includes('tdm_concurrency')) {
      fail('La identidad E2E ve una base que no es tdm_e2e.')
    }
  }
}

let identityChecked = false

export async function assertIsolatedRuntime(identify = null) {
  if (identityChecked) {
    return
  }

  const runIdentify =
    identify ??
    (async () => {
      const { dockerPhp } = await import('./reset.js')
      const { stdout } = await dockerPhp('tests/E2e/bin/identify.php')
      return stdout
    })

  assertIsolatedIdentityOutput(await runIdentify())
  identityChecked = true
}

export function resetIsolatedRuntimeCheck() {
  identityChecked = false
}
