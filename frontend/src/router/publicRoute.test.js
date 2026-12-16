import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

import { browserHrefForAuth, isPublicRoute } from './publicRoute.js'

const dir = dirname(fileURLToPath(import.meta.url))

describe('isPublicRoute', () => {
  it('exige metadata pública explícita', () => {
    assert.equal(isPublicRoute({ meta: { public: true, requiresAuth: false } }), true)
    assert.equal(isPublicRoute({ meta: { requiresAuth: false } }), false)
    assert.equal(isPublicRoute({ meta: { public: true } }), false)
    assert.equal(isPublicRoute({ meta: {} }), false)
    assert.equal(isPublicRoute({}), false)
    assert.equal(isPublicRoute(null), false)
  })

  it('prepara la redirect URI con la ruta administrativa de destino', () => {
    assert.equal(
      browserHrefForAuth('http://localhost:5174/p/uuid', '/tournaments'),
      'http://localhost:5174/tournaments',
    )
    assert.equal(
      browserHrefForAuth('http://localhost:5174/tournaments/4', '/tournaments/4'),
      null,
    )
    assert.equal(
      browserHrefForAuth('http://localhost:5174/p/uuid?x=1#ficha', '/tournaments?page=2#lista'),
      'http://localhost:5174/tournaments?page=2#lista',
    )
  })
})

describe('arranque público', () => {
  it('la ficha de competencia es pública y no exige autenticación', () => {
    const router = readFileSync(join(dir, 'index.js'), 'utf8')
    const start = router.indexOf("path: '/p/:publicId/competitions/:competitionId'")
    const block = router.slice(start, start + 320)

    assert.notEqual(start, -1)
    assert.match(block, /name: 'public-competition'/)
    assert.match(block, /public: true/)
    assert.match(block, /requiresAuth: false/)
  })

  it('inicializa Keycloak solo si la entrada no es pública', () => {
    const main = readFileSync(join(dir, '../main.js'), 'utf8')

    assert.match(main, /app\.mount\('#app'\)\s*if \(!isPublicRoute\(initial\)\) \{\s*void authStore\.initialize\(router\)/s)
  })

  it('el cliente público no usa la sesión administrativa', () => {
    const source = readFileSync(join(dir, '../services/publicHttpClient.js'), 'utf8')
    const http = readFileSync(join(dir, '../services/httpClient.js'), 'utf8')

    assert.match(source, /resolveHttpBaseUrl/)
    assert.match(http, /export function resolveHttpBaseUrl/)
    assert.equal(source.includes('authStore'), false)
    assert.equal(source.includes('getToken'), false)
    assert.equal(source.includes('keycloak'), false)
    assert.equal(source.includes('setupHttpInterceptors'), false)
    assert.equal(source.includes('clearSession'), false)
  })

  it('inicializa Keycloak una sola vez y solo fuera del portal', () => {
    const guards = readFileSync(join(dir, 'guards.js'), 'utf8')
    const auth = readFileSync(join(dir, '../stores/auth.js'), 'utf8')

    assert.match(guards, /if \(isPublicRoute\(to\)\) \{\s*return true/s)
    assert.match(guards, /browserHrefForAuth/)
    assert.match(guards, /await authStore\.initialize\(router\)/)
    assert.match(auth, /initializePromise/)
    assert.match(auth, /initKeycloak\(\)/)
    assert.match(readFileSync(join(dir, '../auth/keycloak.js'), 'utf8'), /onLoad: config\.onLoad/)
  })
})
