import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { isPrivateLanHostname, resolveBrowserKeycloakUrl } from './keycloakUrl.js'

const configured = 'http://localhost:8180'
const development = { DEV: true, MODE: 'development' }
const production = { DEV: false, MODE: 'production' }
const e2e = { DEV: true, MODE: 'e2e' }

function page(hostname, origin = `http://${hostname}:5173`, extra = {}) {
  return {
    hostname,
    origin,
    protocol: 'http:',
    port: '5173',
    ...extra,
  }
}

describe('resolveBrowserKeycloakUrl', () => {
  it('deja la URL configurada en desarrollo sobre localhost', () => {
    assert.equal(
      resolveBrowserKeycloakUrl(configured, page('localhost', 'http://localhost:5173'), development),
      configured,
    )
  })

  it('deja la URL configurada en desarrollo sobre 127.0.0.1', () => {
    assert.equal(
      resolveBrowserKeycloakUrl(configured, page('127.0.0.1', 'http://127.0.0.1:5173'), development),
      configured,
    )
  })

  it('usa el origen de la página en desarrollo mediante IP privada', () => {
    assert.equal(
      resolveBrowserKeycloakUrl(configured, page('192.168.1.166'), development),
      'http://192.168.1.166:5173',
    )
    assert.equal(
      resolveBrowserKeycloakUrl(configured, page('10.0.0.8'), development),
      'http://10.0.0.8:5173',
    )
    assert.equal(
      resolveBrowserKeycloakUrl(configured, page('172.16.0.4'), development),
      'http://172.16.0.4:5173',
    )
  })

  it('deja la URL configurada para un host público en desarrollo', () => {
    assert.equal(
      resolveBrowserKeycloakUrl(configured, page('tdm.example.com', 'http://tdm.example.com:5173'), development),
      configured,
    )
    assert.equal(
      resolveBrowserKeycloakUrl(configured, page('8.8.8.8'), development),
      configured,
    )
  })

  it('conserva VITE_KEYCLOAK_URL para un dominio de producción', () => {
    assert.equal(
      resolveBrowserKeycloakUrl(
        'https://auth.example.com',
        {
          hostname: 'tdm.example.com',
          origin: 'https://tdm.example.com',
          protocol: 'https:',
          port: '',
        },
        production,
      ),
      'https://auth.example.com',
    )
  })

  it('conserva VITE_KEYCLOAK_URL para una IP privada en un build de producción', () => {
    assert.equal(
      resolveBrowserKeycloakUrl(configured, page('192.168.1.166'), production),
      configured,
    )
  })

  it('conserva la URL configurada en el entorno E2E aislado', () => {
    assert.equal(
      resolveBrowserKeycloakUrl(
        configured,
        page('localhost', 'http://localhost:5174', { port: '5174' }),
        e2e,
      ),
      configured,
    )
    assert.equal(
      resolveBrowserKeycloakUrl(configured, page('192.168.1.166'), e2e),
      configured,
    )
  })
})

describe('isPrivateLanHostname', () => {
  it('acepta solo rangos privados contemplados con octetos válidos', () => {
    assert.equal(isPrivateLanHostname('192.168.1.166'), true)
    assert.equal(isPrivateLanHostname('10.0.0.1'), true)
    assert.equal(isPrivateLanHostname('172.31.255.255'), true)
    assert.equal(isPrivateLanHostname('192.168.1.999'), false)
    assert.equal(isPrivateLanHostname('172.15.0.4'), false)
    assert.equal(isPrivateLanHostname('localhost'), false)
  })
})
