import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadEnv } from 'vite'

import viteConfig from '../../vite.config.js'
import {
  FrontendIsolationError,
  assertE2eProcessEnv,
  resolveApiBaseUrl,
} from './e2eIsolation.js'

const validEnv = {
  VITE_KEYCLOAK_URL: 'http://localhost:8180',
  VITE_KEYCLOAK_REALM: 'tdm-e2e',
  VITE_KEYCLOAK_CLIENT_ID: 'tdm-frontend',
  VITE_KEYCLOAK_ON_LOAD: 'login-required',
  VITE_KEYCLOAK_REDIRECT_URI: '',
  VITE_API_URL: 'http://localhost:8081/api/v1',
}

const page = {
  protocol: 'http:',
  hostname: 'localhost',
  port: '5174',
  host: 'localhost:5174',
}

const previousApiUrl = process.env.VITE_API_URL

afterEach(() => {
  if (previousApiUrl === undefined) {
    delete process.env.VITE_API_URL
  } else {
    process.env.VITE_API_URL = previousApiUrl
  }
})

describe('contrato E2E', () => {
  it('acepta el contrato y usa la API :8081', () => {
    assert.doesNotThrow(() => assertE2eProcessEnv(validEnv))
    assert.equal(
      resolveApiBaseUrl({
        mode: 'e2e',
        env: validEnv,
        location: page,
        fallback: () => {
          throw new Error('fallback')
        },
      }),
      'http://localhost:8081/api/v1',
    )
  })

  it('rechaza la API de desarrollo sin llamar al fallback', () => {
    let called = false

    assert.throws(
      () =>
        resolveApiBaseUrl({
          mode: 'e2e',
          env: { ...validEnv, VITE_API_URL: 'http://localhost:8080/api/v1' },
          location: page,
          fallback: () => {
            called = true
            return 'http://localhost:8080/api/v1'
          },
        }),
      FrontendIsolationError,
    )
    assert.equal(called, false)
  })

  it('rechaza el realm de desarrollo', () => {
    assert.throws(
      () => assertE2eProcessEnv({ ...validEnv, VITE_KEYCLOAK_REALM: 'tdm' }),
      /tdm-e2e/,
    )
  })

  it('rechaza una redirect con path', () => {
    assert.throws(
      () =>
        assertE2eProcessEnv({
          ...validEnv,
          VITE_KEYCLOAK_REDIRECT_URI: 'http://localhost:5174/tournaments/3',
        }),
      /origen/,
    )
  })

  it('el modo development en el puerto 5174 no arma la URL de :8080', () => {
    let called = false

    assert.throws(
      () =>
        resolveApiBaseUrl({
          mode: 'development',
          env: { ...validEnv, VITE_API_URL: '', VITE_KEYCLOAK_REALM: 'tdm' },
          location: page,
          fallback: () => {
            called = true
            return 'http://localhost:8080/api/v1'
          },
        }),
      /5174/,
    )
    assert.equal(called, false)
  })

  it('el modo development en :5173 conserva el fallback', () => {
    assert.equal(
      resolveApiBaseUrl({
        mode: 'development',
        env: { VITE_API_URL: '' },
        location: { ...page, port: '5173', host: 'localhost:5173' },
        fallback: () => 'http://localhost:8080/api/v1',
      }),
      'http://localhost:8080/api/v1',
    )
  })

  it('el modo development no fija host ni puerto', async () => {
    const resolved = await viteConfig({ mode: 'development', command: 'serve' })

    assert.equal(resolved.server?.host, undefined)
    assert.equal(resolved.server?.port, undefined)
    assert.equal(resolved.envDir, undefined)
    assert.equal(typeof resolved.server?.proxy?.['/realms']?.configure, 'function')
  })

  it('el modo e2e escucha solo en 5174', async () => {
    const previous = process.env.VITE_API_URL
    delete process.env.VITE_API_URL

    try {
      const resolved = await viteConfig({ mode: 'e2e', command: 'serve' })

      assert.equal(resolved.server.host, true)
      assert.equal(resolved.server.port, 5174)
      assert.equal(resolved.server.strictPort, true)
      assert.equal(resolved.server.proxy, undefined)
      assert.equal(resolved.envDir, fileURLToPath(new URL('../../e2e/env', import.meta.url)))
    } finally {
      if (previous === undefined) {
        delete process.env.VITE_API_URL
      } else {
        process.env.VITE_API_URL = previous
      }
    }
  })

  it('una variable del proceso pisa .env.e2e', () => {
    process.env.VITE_API_URL = 'http://localhost:8080/api/v1'
    const effective = loadEnv(
      'e2e',
      fileURLToPath(new URL('../../e2e/env', import.meta.url)),
      'VITE_',
    )

    assert.equal(effective.VITE_API_URL, 'http://localhost:8080/api/v1')
    assert.equal(effective.VITE_KEYCLOAK_REALM, 'tdm-e2e')
    assert.throws(() => assertE2eProcessEnv(effective), /8081/)
  })
})
