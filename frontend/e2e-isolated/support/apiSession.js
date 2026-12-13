import {
  assertAuthorizedApiUrl,
  assertAuthorizedRedirect,
  assertIsolatedRuntime,
  resolveAuthorizedApiUrl,
} from './apiDestination.js'
import { APPLICATION_ROLES } from './env.js'
import { assertExpectedStatus } from './httpStatus.js'
import { assertRoleProfile } from './roleProfile.js'

export const ISOLATED_TOKEN_ISSUER = 'http://localhost:8180/realms/tdm-e2e'

const sessions = new WeakMap()
const closeWatched = new WeakSet()

function redact(text) {
  return String(text ?? '')
    .replace(/Bearer\s+\S+/gi, '[redacted]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted]')
    .replace(/((?:set-)?cookie|authorization)\s*[:=]\s*[^\s;]+/gi, '$1=[redacted]')
    .replace(
      /([?&](?:code|access_token|refresh_token|id_token|password|code_verifier|session_state)=)[^&\s]*/gi,
      '$1[redacted]',
    )
}

function fail(message) {
  throw new Error(redact(message))
}

export function readTokenClaims(authorization) {
  const token = String(authorization ?? '').replace(/^Bearer\s+/i, '')
  const payload = token.split('.')[1]

  if (!payload) {
    fail('El token de la sesión no tiene un cuerpo legible.')
  }

  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    fail('El token de la sesión no tiene un cuerpo legible.')
  }
}

export function assertIsolatedTokenIssuer(claims) {
  const issuer = String(claims?.iss ?? '').replace(/\/$/, '')

  if (issuer !== ISOLATED_TOKEN_ISSUER) {
    fail('El token capturado no pertenece al realm tdm-e2e.')
  }
}

function tokenExpiryMs(claims) {
  return typeof claims?.exp === 'number' ? claims.exp * 1000 : null
}

export function sessionNeedsRenewal(authorization, now = Date.now()) {
  const expiry = tokenExpiryMs(readTokenClaims(authorization))
  return expiry !== null && expiry <= now + 5_000
}

function assertTokenMatchesProfile(claims, context) {
  if (!claims?.sub) {
    fail('El token capturado no identifica al usuario.')
  }

  if (context.profileEmail && claims.email && claims.email !== context.profileEmail) {
    fail('El token capturado no corresponde al usuario autenticado.')
  }

  const roles = claims?.realm_access?.roles

  if (context.role && Array.isArray(roles)) {
    if (!roles.includes(context.role)) {
      fail('El token capturado no corresponde al rol autenticado.')
    }

    const applicationRoles = roles.filter((role) => APPLICATION_ROLES.includes(role))

    if (applicationRoles.length !== 1 || applicationRoles[0] !== context.role) {
      fail('El token capturado incluye otro rol de aplicación.')
    }
  }
}

function watchPageClose(page) {
  if (closeWatched.has(page) || typeof page.once !== 'function') {
    return
  }

  closeWatched.add(page)
  page.once('close', () => {
    clearApiSession(page)
    closeWatched.delete(page)
  })
}

export function bindApiSession(page, authorization, context = {}) {
  if (!page || typeof page !== 'object') {
    fail('La sesión API necesita la página del navegador.')
  }

  if (typeof authorization !== 'string' || !/^Bearer\s+\S+/i.test(authorization)) {
    fail('La sesión API no recibió un token de la sesión del navegador.')
  }

  const claims = readTokenClaims(authorization)
  assertIsolatedTokenIssuer(claims)

  const previous = sessions.get(page)
  const nextContext = {
    role: context.role ?? previous?.role ?? null,
    profileEmail: context.profileEmail ?? previous?.profileEmail ?? null,
  }

  assertTokenMatchesProfile(claims, nextContext)

  if (context.sameSubject && previous?.subject && claims.sub !== previous.subject) {
    fail('La renovación no conservó la identidad del usuario.')
  }

  sessions.set(page, {
    authorization,
    generation: (previous?.generation ?? 0) + 1,
    subject: claims.sub,
    role: nextContext.role,
    profileEmail: nextContext.profileEmail,
  })
  watchPageClose(page)
}

export function clearApiSession(page) {
  if (page && typeof page === 'object') {
    sessions.delete(page)
  }
}

export function hasApiSession(page) {
  return sessions.has(page)
}

export function sessionIdentity(page) {
  const session = sessions.get(page)

  if (!session) {
    return null
  }

  return {
    subject: session.subject,
    role: session.role,
    email: session.profileEmail,
    generation: session.generation,
  }
}

export function watchApiAuthorization(page) {
  let timer
  let onRequest

  const promise = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      page.off('request', onRequest)
      reject(new Error('No se capturó la sesión API del login.'))
    }, 30_000)

    onRequest = (request) => {
      let url

      try {
        url = assertAuthorizedApiUrl(request.url())
      } catch {
        return
      }

      if (url.pathname !== '/api/v1/me') {
        return
      }

      const header = request.headers().authorization

      if (!header) {
        return
      }

      clearTimeout(timer)
      page.off('request', onRequest)
      resolve(header)
    }

    page.on('request', onRequest)
  })

  return {
    promise,
    cancel() {
      clearTimeout(timer)
      if (onRequest) {
        page.off('request', onRequest)
      }
    },
  }
}

async function send(url, { method, data, authorization }) {
  assertAuthorizedApiUrl(url)

  const headers = { Accept: 'application/json' }

  if (data !== undefined) {
    headers['Content-Type'] = 'application/json'
  }

  if (authorization) {
    headers.Authorization = authorization
  }

  let response

  try {
    response = await fetch(url, {
      method,
      headers,
      body: data === undefined ? undefined : JSON.stringify(data),
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    })
  } catch (error) {
    fail(`No se pudo completar ${method} ${new URL(url).pathname}. ${error?.message ?? ''}`.trim())
  }

  if (response.url) {
    assertAuthorizedApiUrl(response.url)
  }

  assertAuthorizedRedirect(response.status, response.headers.get('location'), url)

  const text = await response.text()
  let body = null

  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = null
    }
  }

  return { status: response.status, body, pathname: new URL(url).pathname }
}

export async function renewApiSession(page) {
  const previous = sessions.get(page)

  if (!previous) {
    fail('No hay una sesión API vigente para renovar.')
  }

  const pending = watchApiAuthorization(page)
  pending.promise.catch(() => {})

  try {
    await page.reload()
  } catch (error) {
    pending.cancel()
    clearApiSession(page)
    fail(`No se pudo renovar la sesión API. ${error?.message ?? ''}`.trim())
  }

  let authorization

  try {
    authorization = await pending.promise
  } catch (error) {
    pending.cancel()
    clearApiSession(page)
    fail(`No se pudo renovar la sesión API. ${error?.message ?? ''}`.trim())
  }

  try {
    bindApiSession(page, authorization, {
      role: previous.role,
      profileEmail: previous.profileEmail,
      sameSubject: true,
    })
  } catch (error) {
    clearApiSession(page)
    throw error
  }

  const renewed = sessions.get(page)
  const profileResponse = await send(resolveAuthorizedApiUrl('/me'), {
    method: 'GET',
    authorization: renewed.authorization,
  })

  if (profileResponse.status !== 200) {
    clearApiSession(page)
    fail('La renovación no pudo confirmar el perfil autenticado.')
  }

  try {
    const profile = profileResponse.body?.data
    if (previous.role) {
      assertRoleProfile(profile, previous.role)
    }

    if (previous.profileEmail && profile?.email !== previous.profileEmail) {
      fail('La renovación no conservó la identidad del usuario.')
    }
  } catch (error) {
    clearApiSession(page)
    throw error
  }

  return sessionIdentity(page)
}

export async function publicApiRequest({ method = 'GET', path, data, expectedStatus }) {
  const url = resolveAuthorizedApiUrl(path)
  await assertIsolatedRuntime()
  const result = await send(url, { method, data, authorization: null })

  if (expectedStatus !== undefined) {
    assertExpectedStatus(result.status, expectedStatus, `${method} ${result.pathname}`)
  }

  return result
}

/** Bearer deliberadamente inválido. No acepta un token del llamador. */
export async function invalidBearerApiRequest({ method = 'GET', path, data, expectedStatus }) {
  if (expectedStatus === undefined) {
    fail('La solicitud directa tiene que declarar el código esperado.')
  }

  const url = resolveAuthorizedApiUrl(path)
  await assertIsolatedRuntime()
  const result = await send(url, { method, data, authorization: 'Bearer invalid-token' })
  assertExpectedStatus(result.status, expectedStatus, `${method} ${result.pathname}`)
  return result
}

export async function apiRequest(page, { method = 'GET', path, data, expectedStatus, auth = true }) {
  if (expectedStatus === undefined) {
    fail('La solicitud directa tiene que declarar el código esperado.')
  }

  const url = resolveAuthorizedApiUrl(path)
  await assertIsolatedRuntime()

  if (!auth) {
    const result = await send(url, { method, data, authorization: null })
    assertExpectedStatus(result.status, expectedStatus, `${method} ${result.pathname}`)
    return result
  }

  if (typeof page?.isClosed === 'function' && page.isClosed()) {
    clearApiSession(page)
    fail('La página se cerró y la sesión API ya no es válida.')
  }

  let session = sessions.get(page)

  if (!session) {
    fail('No hay una sesión API vigente para esta página.')
  }

  const generation = session.generation
  const subject = session.subject

  if (expectedStatus !== 401 && sessionNeedsRenewal(session.authorization)) {
    await renewApiSession(page)
    session = sessions.get(page)

    if (!session || session.subject !== subject) {
      clearApiSession(page)
      fail('La renovación no conservó la sesión del usuario.')
    }
  }

  if (!session || session.generation < generation) {
    fail('La sesión API cambió antes de enviar la solicitud.')
  }

  const authorization = session.authorization
  const result = await send(url, { method, data, authorization })

  if (sessions.get(page)?.authorization !== authorization) {
    fail('La sesión API cambió durante la solicitud.')
  }

  assertExpectedStatus(result.status, expectedStatus, `${method} ${result.pathname}`)
  return result
}

export function collectionData(body) {
  return Array.isArray(body?.data) ? body.data : []
}
