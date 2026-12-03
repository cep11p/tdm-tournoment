/**
 * Redirect URI de Authorization Code + PKCE y fragmento de la ruta.
 * El token no se guarda: sessionStorage solo lleva el hash de la página,
 * atado al state de ese intento, y se borra al consumirlo.
 */

export class KeycloakConfigError extends Error {
  constructor(message) {
    super(message)
    this.name = 'KeycloakConfigError'
  }
}

export const AUTH_RETURN_STORAGE_KEY = 'tdm-auth-return'

const AUTH_RETURN_MAX_AGE_MS = 60 * 60 * 1000

const OAUTH_CALLBACK_PARAM_KEYS = [
  'code',
  'state',
  'session_state',
  'iss',
  'error',
  'error_description',
  'error_uri',
  'kc_action',
  'kc_action_status',
]

let boundAttempt = null

function nonEmpty(params, key) {
  const value = params.get(key)

  return typeof value === 'string' && value.length > 0
}

/**
 * Callback real de Keycloak (code + state + session_state, o error + state).
 * `code` o `state` sueltos son query de la aplicación y se conservan.
 */
export function isOAuthCallbackParams(params) {
  if (!nonEmpty(params, 'state')) {
    return false
  }

  if (nonEmpty(params, 'error')) {
    return true
  }

  return nonEmpty(params, 'code') && nonEmpty(params, 'session_state')
}

export function appSearch(search) {
  const raw = search || ''
  const query = raw.startsWith('?') ? raw.slice(1) : raw

  if (!query) {
    return ''
  }

  const params = new URLSearchParams(query)

  if (!isOAuthCallbackParams(params)) {
    return raw.startsWith('?') ? raw : `?${raw}`
  }

  for (const key of OAUTH_CALLBACK_PARAM_KEYS) {
    params.delete(key)
  }

  const rest = params.toString()

  return rest ? `?${rest}` : ''
}

function rawPathname(href) {
  const withoutHash = String(href).split('#')[0]
  const withoutQuery = withoutHash.split('?')[0]
  const scheme = withoutQuery.indexOf('://')
  const pathStart = withoutQuery.indexOf('/', scheme === -1 ? 0 : scheme + 3)

  return pathStart === -1 ? '/' : withoutQuery.slice(pathStart)
}

function assertSafeHttpUrl(url, rawPath) {
  if (url.username || url.password) {
    throw new KeycloakConfigError('La redirect URI no admite credenciales en la URL.')
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new KeycloakConfigError(
      `La redirect URI debe usar http o https. Esquema actual: "${url.protocol}".`,
    )
  }

  if (
    !url.pathname.startsWith('/') ||
    url.pathname.startsWith('//') ||
    url.pathname.includes('\\') ||
    /(^|\/)\.\.($|\/)/.test(url.pathname) ||
    /(^|\/)\.\.($|\/)/.test(rawPath) ||
    /\\|%5c|%2e%2e/i.test(rawPath)
  ) {
    throw new KeycloakConfigError('La redirect URI tiene un path no permitido.')
  }
}

export function buildSameOriginRedirectUri(href) {
  const url = new URL(href)

  assertSafeHttpUrl(url, rawPathname(href))

  return url.origin + url.pathname + appSearch(url.search)
}

/**
 * `explicit` es el origen permitido, no la redirect URI.
 * Una URL fija no puede coincidir con cada recarga: path y query salen de la página.
 * Un path, una query, un fragmento u otro origen no se reescriben.
 */
export function resolveRedirectUri(href, explicit = '') {
  const dynamic = buildSameOriginRedirectUri(href)
  const pinned = typeof explicit === 'string' ? explicit.trim() : ''

  if (!pinned) {
    return dynamic
  }

  let configured

  try {
    configured = new URL(pinned)
  } catch {
    throw new KeycloakConfigError('VITE_KEYCLOAK_REDIRECT_URI no es una URL absoluta válida.')
  }

  assertSafeHttpUrl(configured, rawPathname(pinned))

  if (configured.hash) {
    throw new KeycloakConfigError('VITE_KEYCLOAK_REDIRECT_URI no puede incluir un fragmento.')
  }

  const page = new URL(href)

  if (configured.origin !== page.origin) {
    throw new KeycloakConfigError(
      `VITE_KEYCLOAK_REDIRECT_URI ("${configured.origin}") está en otro origen. La página está en ${page.origin}.`,
    )
  }

  if (configured.pathname !== '/') {
    throw new KeycloakConfigError(
      'VITE_KEYCLOAK_REDIRECT_URI solo puede ser el origen permitido. Un path fijo no se reinterpreta.',
    )
  }

  if (configured.search) {
    throw new KeycloakConfigError('VITE_KEYCLOAK_REDIRECT_URI no puede incluir una query.')
  }

  return dynamic
}

const BENIGN_NAVIGATION_FAILURES = new Set([4, 8, 16])

export function isBenignNavigationFailure(error) {
  return BENIGN_NAVIGATION_FAILURES.has(error?.type)
}

/**
 * Confirma la ruta en Vue Router sin esperarla.
 * Esperarla antes de isReady traba el guard, que espera isReady.
 * replace() cambia pendingLocation al toque: la navegación inicial, al
 * reanudar, queda cancelada y no vuelve a escribir el hash de OAuth.
 * Vue Router 5 resuelve los fallos de navegación; un rechazo de otro tipo
 * sí se informa.
 */
export function confirmAuthenticatedLocation(router, href, hash, onError) {
  const pending = router.replace(authenticatedRouterLocation(href, hash))

  if (pending && typeof pending.catch === 'function') {
    pending.catch((error) => {
      if (!isBenignNavigationFailure(error) && typeof onError === 'function') {
        onError(error)
      }
    })
  }
}

export function logoutRedirectUri(href) {
  const url = new URL(href)

  assertSafeHttpUrl(url, rawPathname(href))

  return url.origin
}

export function isSafeAppHash(hash) {
  if (typeof hash !== 'string' || hash.length < 2 || hash.length > 200 || !hash.startsWith('#')) {
    return false
  }

  if (hash.startsWith('#//') || hash.includes('\\') || hash.includes('://')) {
    return false
  }

  return !isOAuthCallbackParams(new URLSearchParams(hash.slice(1)))
}

export function queryFromSearch(search) {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const query = {}

  for (const [key, value] of params.entries()) {
    if (query[key] === undefined) {
      query[key] = value
    } else if (Array.isArray(query[key])) {
      query[key].push(value)
    } else {
      query[key] = [query[key], value]
    }
  }

  return query
}

/**
 * Ubicación que Vue Router debe confirmar después del callback.
 * keycloak-js limpia el hash con history.replaceState y el router no se entera:
 * sin este replace, la navegación inicial vuelve a escribir el callback.
 * `force` cubre la raíz, donde un replace idéntico a la ruta actual se descarta
 * y deja history.state apuntando al hash de OAuth.
 */
export function authenticatedRouterLocation(href, hash = '') {
  const url = new URL(href)
  const search = appSearch(url.search)

  return {
    path: url.pathname,
    query: queryFromSearch(search),
    hash: isSafeAppHash(hash) ? hash : '',
    force: true,
  }
}

function returnPath(href) {
  const url = new URL(href)

  return url.pathname + appSearch(url.search)
}

function callbackState(href) {
  const url = new URL(href)
  const hashParams = new URLSearchParams(url.hash.startsWith('#') ? url.hash.slice(1) : '')

  if (isOAuthCallbackParams(hashParams)) {
    return hashParams.get('state')
  }

  const searchParams = new URLSearchParams(url.search)

  if (isOAuthCallbackParams(searchParams)) {
    return searchParams.get('state')
  }

  return null
}

function storageOf(storage) {
  if (storage) {
    return storage
  }

  if (typeof window === 'undefined') {
    return null
  }

  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

function readReturn(storage) {
  try {
    const raw = storage.getItem(AUTH_RETURN_STORAGE_KEY)

    if (!raw) {
      return null
    }

    const parsed = JSON.parse(raw)

    if (!parsed || typeof parsed.path !== 'string' || typeof parsed.hash !== 'string') {
      return null
    }

    if (typeof parsed.at !== 'number' || Date.now() - parsed.at > AUTH_RETURN_MAX_AGE_MS) {
      return null
    }

    return parsed
  } catch {
    return null
  }
}

function writeReturn(storage, entry) {
  storage.setItem(AUTH_RETURN_STORAGE_KEY, JSON.stringify(entry))
}

function removeReturn(storage) {
  try {
    storage.removeItem(AUTH_RETURN_STORAGE_KEY)
  } catch {
    // Sin storage no hay hash que restaurar. La ruta sigue en el redirect_uri.
  }
}

export function prepareAuthReturn(href = window.location.href, storage) {
  const target = storageOf(storage)

  if (!target) {
    boundAttempt = null
    return
  }

  try {
    const state = callbackState(href)

    if (state) {
      const saved = readReturn(target)

      if (!saved || saved.path !== returnPath(href) || !isSafeAppHash(saved.hash)) {
        removeReturn(target)
        boundAttempt = null
        return
      }

      saved.attempt = state
      writeReturn(target, saved)
      boundAttempt = state
      return
    }

    boundAttempt = null
    const hash = new URL(href).hash

    if (!isSafeAppHash(hash)) {
      removeReturn(target)
      return
    }

    writeReturn(target, {
      attempt: null,
      path: returnPath(href),
      hash,
      at: Date.now(),
    })
  } catch {
    boundAttempt = null
    removeReturn(target)
  }
}

export function consumeAuthReturn(href = window.location.href, storage) {
  const attempt = boundAttempt
  boundAttempt = null
  const target = storageOf(storage)

  if (!target) {
    return ''
  }

  const saved = readReturn(target)
  removeReturn(target)

  if (!attempt || !saved || saved.attempt !== attempt) {
    return ''
  }

  if (saved.path !== returnPath(href) || !isSafeAppHash(saved.hash)) {
    return ''
  }

  return saved.hash
}
