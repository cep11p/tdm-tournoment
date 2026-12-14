import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import viteConfig from './vite.config.js'
import {
  rewriteKeycloakCookies,
  rewriteKeycloakText,
  shouldRewriteLanCookies,
} from './lanKeycloakProxy.js'

describe('lan Keycloak proxy rewrites', () => {
  it('cambia el origen público de Keycloak por el de la página', () => {
    assert.equal(
      rewriteKeycloakText(
        '{"authorization_endpoint":"http://localhost:8180/realms/tdm/protocol/openid-connect/auth"}',
        'http://192.168.1.166:5173',
      ),
      '{"authorization_endpoint":"http://192.168.1.166:5173/realms/tdm/protocol/openid-connect/auth"}',
    )
  })

  it('deja las cookies usables en HTTP de la red local', () => {
    assert.deepEqual(
      rewriteKeycloakCookies([
        'AUTH_SESSION_ID=abc;Version=1;Path=/realms/tdm/;Secure;HttpOnly;SameSite=None',
      ]),
      ['AUTH_SESSION_ID=abc;Version=1;Path=/realms/tdm/;HttpOnly;SameSite=Lax'],
    )
  })

  it('reescribe cookies solo para hosts privados de LAN', () => {
    assert.equal(shouldRewriteLanCookies('192.168.1.166:5173'), true)
    assert.equal(shouldRewriteLanCookies('10.0.0.8:5173'), true)
    assert.equal(shouldRewriteLanCookies('localhost:5173'), false)
    assert.equal(shouldRewriteLanCookies('127.0.0.1:5173'), false)
    assert.equal(shouldRewriteLanCookies('tdm.example.com:5173'), false)
  })

  it('registra el proxy solo en el servidor de desarrollo', async () => {
    const development = await viteConfig({ mode: 'development', command: 'serve' })
    const productionBuild = await viteConfig({ mode: 'production', command: 'build' })

    assert.equal(typeof development.server?.proxy?.['/realms']?.configure, 'function')
    assert.equal(productionBuild.server?.proxy, undefined)
  })
})
