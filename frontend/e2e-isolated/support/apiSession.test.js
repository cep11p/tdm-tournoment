import assert from 'node:assert/strict'
import test from 'node:test'

import { assertIsolatedRuntime, resetIsolatedRuntimeCheck } from './apiDestination.js'
import {
  apiRequest,
  bindApiSession,
  clearApiSession,
  hasApiSession,
  renewApiSession,
  sessionIdentity,
} from './apiSession.js'
import { EXPECTED_ROLE_PERMISSIONS } from './roleProfile.js'

const IDENTITY = [
  'Base efectiva: tdm_e2e',
  'Usuario efectivo: tdm_e2e@%',
  'Esquemas visibles: information_schema, tdm_e2e',
  'Motor de mesas: desactivado',
  'Issuer: http://localhost:8180/realms/tdm-e2e',
].join('\n')

function token(overrides = {}) {
  const claims = {
    iss: 'http://localhost:8180/realms/tdm-e2e',
    sub: 'player-subject',
    email: 'player@tdm.local',
    exp: Math.floor(Date.now() / 1000) + 600,
    realm_access: { roles: ['player', 'offline_access'] },
    ...overrides,
  }
  const header = Buffer.from('{"alg":"none"}').toString('base64url')
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url')
  return `Bearer ${header}.${payload}.sig`
}

function playerProfile(overrides = {}) {
  return {
    name: 'Player TDM',
    email: 'player@tdm.local',
    roles: ['player', 'offline_access'],
    permissions: [...EXPECTED_ROLE_PERMISSIONS.player],
    capabilities: { table_allocation_enabled: false },
    ...overrides,
  }
}

function jsonResponse(status, body, extra = {}) {
  return {
    status,
    url: extra.url ?? 'http://localhost:8081/api/v1/me',
    headers: {
      get(name) {
        return extra.headers?.[name] ?? extra.headers?.[String(name).toLowerCase()] ?? null
      },
    },
    async text() {
      return body === undefined ? '' : JSON.stringify(body)
    },
  }
}

function createPage() {
  const listeners = new Map()

  return {
    closed: false,
    reloadImpl: async () => {},
    on(event, handler) {
      const list = listeners.get(event) ?? []
      list.push(handler)
      listeners.set(event, list)
    },
    off(event, handler) {
      listeners.set(
        event,
        (listeners.get(event) ?? []).filter((item) => item !== handler),
      )
    },
    once(event, handler) {
      this.on(event, handler)
    },
    emit(event, payload) {
      for (const handler of [...(listeners.get(event) ?? [])]) {
        handler(payload)
      }
    },
    isClosed() {
      return this.closed
    },
    async reload() {
      await this.reloadImpl()
    },
  }
}

function meRequest(authorization) {
  return {
    url: () => 'http://localhost:8081/api/v1/me',
    headers: () => ({ authorization }),
  }
}

async function withFetch(handler, run) {
  const original = globalThis.fetch
  const calls = []

  globalThis.fetch = async (url, options) => {
    calls.push({
      url: String(url),
      method: options?.method,
      authorization: options?.headers?.Authorization ?? null,
      redirect: options?.redirect,
    })
    return handler(String(url), options, calls.length)
  }

  try {
    await run(calls)
  } finally {
    globalThis.fetch = original
  }
}

test.beforeEach(async () => {
  resetIsolatedRuntimeCheck()
  await assertIsolatedRuntime(async () => IDENTITY)
})

test('cada página conserva su propia sesión y el cambio de usuario la invalida', () => {
  const first = createPage()
  const second = createPage()

  bindApiSession(first, token({ sub: 'first' }), { role: 'player', profileEmail: 'player@tdm.local' })
  bindApiSession(second, token({ sub: 'second' }), { role: 'player', profileEmail: 'player@tdm.local' })

  assert.equal(hasApiSession(first), true)
  assert.equal(hasApiSession(second), true)

  clearApiSession(first)
  assert.equal(hasApiSession(first), false)
  assert.equal(hasApiSession(second), true)

  bindApiSession(second, token({ sub: 'replacement' }), { role: 'player', profileEmail: 'player@tdm.local' })
  assert.equal(sessionIdentity(second).subject, 'replacement')

  clearApiSession(second)
  assert.equal(hasApiSession(second), false)
})

test('no acepta una sesión sin token de navegador', () => {
  assert.throws(() => bindApiSession(createPage(), ''))
  assert.throws(() => bindApiSession(null, token()))
})

test('rechaza un token de otro issuer o de otro usuario', () => {
  const page = createPage()

  assert.throws(() => bindApiSession(page, token({ iss: 'http://localhost:8180/realms/tdm' })))
  assert.throws(() =>
    bindApiSession(page, token({ email: 'admin@tdm.local' }), {
      role: 'player',
      profileEmail: 'player@tdm.local',
    }),
  )
  assert.equal(hasApiSession(page), false)
})

test('cerrar la página invalida la sesión local', () => {
  const page = createPage()
  bindApiSession(page, token(), { role: 'player', profileEmail: 'player@tdm.local' })
  page.emit('close')
  assert.equal(hasApiSession(page), false)
})

test('un 401 inesperado falla y no repite la solicitud', async () => {
  const page = createPage()
  bindApiSession(page, token(), { role: 'player', profileEmail: 'player@tdm.local' })

  await withFetch(
    async () => jsonResponse(401, { message: 'No autenticado.' }),
    async (calls) => {
      await assert.rejects(
        () => apiRequest(page, { path: '/me', expectedStatus: 200 }),
        /respondió 401; se esperaba 200/,
      )
      assert.equal(calls.length, 1)
    },
  )
})

test('un 401 esperado se comprueba directamente y no se renueva', async () => {
  const page = createPage()
  let reloads = 0
  page.reloadImpl = async () => {
    reloads += 1
  }
  bindApiSession(page, token({ exp: Math.floor(Date.now() / 1000) + 2 }), {
    role: 'player',
    profileEmail: 'player@tdm.local',
  })

  await withFetch(
    async () => jsonResponse(401, { message: 'No autenticado.' }),
    async (calls) => {
      const result = await apiRequest(page, { path: '/tournaments', method: 'POST', data: { name: 'x' }, expectedStatus: 401 })
      assert.equal(result.status, 401)
      assert.equal(calls.length, 1)
      assert.equal(reloads, 0)
    },
  )
})

test('una mutación con 401 inesperado no se repite', async () => {
  const page = createPage()
  bindApiSession(page, token(), { role: 'player', profileEmail: 'player@tdm.local' })

  await withFetch(
    async () => jsonResponse(401, { message: 'No autenticado.' }, { url: 'http://localhost:8081/api/v1/tournaments' }),
    async (calls) => {
      await assert.rejects(() =>
        apiRequest(page, {
          method: 'POST',
          path: '/tournaments',
          data: { name: 'No debe repetirse' },
          expectedStatus: 201,
        }),
      )
      assert.equal(calls.length, 1)
      assert.equal(calls[0].method, 'POST')
    },
  )
})

test('la renovación preventiva conserva identidad y rol, y usa la sesión nueva', async () => {
  const page = createPage()
  const previous = token({ exp: Math.floor(Date.now() / 1000) + 2, sub: 'player-subject' })
  const renewed = token({ exp: Math.floor(Date.now() / 1000) + 600, sub: 'player-subject' })
  bindApiSession(page, previous, { role: 'player', profileEmail: 'player@tdm.local' })
  const before = sessionIdentity(page)

  page.reloadImpl = async () => {
    page.emit('request', meRequest(renewed))
  }

  await withFetch(
    async (url) => {
      if (url.endsWith('/api/v1/me')) {
        return jsonResponse(200, { data: playerProfile() })
      }

      return jsonResponse(200, { data: [] }, { url })
    },
    async (calls) => {
      const result = await apiRequest(page, { path: '/tournaments', expectedStatus: 200 })
      const after = sessionIdentity(page)

      assert.equal(result.status, 200)
      assert.equal(after.subject, before.subject)
      assert.equal(after.role, 'player')
      assert.equal(after.email, 'player@tdm.local')
      assert.equal(after.generation > before.generation, true)
      assert.equal(calls.length, 2)
      assert.equal(calls[0].authorization === renewed, true)
      assert.equal(calls[1].authorization === renewed, true)
      assert.equal(calls[1].authorization === previous, false)
    },
  )
})

test('si falla la renovación no se envía la solicitud', async () => {
  const page = createPage()
  bindApiSession(page, token({ exp: Math.floor(Date.now() / 1000) + 2 }), {
    role: 'player',
    profileEmail: 'player@tdm.local',
  })
  page.reloadImpl = async () => {
    throw new Error('reload failed')
  }

  await withFetch(
    async () => jsonResponse(200, { data: [] }),
    async (calls) => {
      await assert.rejects(() => apiRequest(page, { path: '/tournaments', expectedStatus: 200 }), /renovar/)
      assert.equal(calls.length, 0)
      assert.equal(hasApiSession(page), false)
    },
  )
})

test('la renovación rechaza otra identidad y no reutiliza la sesión anterior', async () => {
  const page = createPage()
  bindApiSession(page, token({ exp: Math.floor(Date.now() / 1000) + 2 }), {
    role: 'player',
    profileEmail: 'player@tdm.local',
  })
  page.reloadImpl = async () => {
    page.emit('request', meRequest(token({ sub: 'other-subject', email: 'admin@tdm.local' })))
  }

  await withFetch(
    async () => jsonResponse(200, { data: playerProfile() }),
    async (calls) => {
      await assert.rejects(() => renewApiSession(page))
      assert.equal(calls.length, 0)
      assert.equal(hasApiSession(page), false)
    },
  )
})

test('una redirección se rechaza sin reenviar el token', async () => {
  const page = createPage()
  bindApiSession(page, token(), { role: 'player', profileEmail: 'player@tdm.local' })

  await withFetch(
    async () =>
      jsonResponse(302, null, {
        url: 'http://localhost:8081/api/v1/me',
        headers: { location: 'http://localhost:8080/api/v1/me' },
      }),
    async (calls) => {
      await assert.rejects(() => apiRequest(page, { path: '/me', expectedStatus: 200 }))
      assert.equal(calls.length, 1)
      assert.equal(calls[0].redirect, 'manual')
    },
  )
})

test('una página cerrada no reutiliza la sesión', async () => {
  const page = createPage()
  bindApiSession(page, token(), { role: 'player', profileEmail: 'player@tdm.local' })
  page.closed = true

  await withFetch(
    async () => jsonResponse(200, { data: playerProfile() }),
    async (calls) => {
      await assert.rejects(() => apiRequest(page, { path: '/me', expectedStatus: 200 }), /cerró/)
      assert.equal(calls.length, 0)
      assert.equal(hasApiSession(page), false)
    },
  )
})
