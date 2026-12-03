import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  AUTH_RETURN_STORAGE_KEY,
  authenticatedRouterLocation,
  buildSameOriginRedirectUri,
  confirmAuthenticatedLocation,
  consumeAuthReturn,
  isBenignNavigationFailure,
  isOAuthCallbackParams,
  isSafeAppHash,
  logoutRedirectUri,
  prepareAuthReturn,
  resolveRedirectUri,
} from './redirect.js'

const page = 'http://localhost:5173/tournaments/3?code=mesa-12&next=https://evil.example/phish#ronda'

function memoryStorage() {
  const data = new Map()

  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  }
}

describe('redirect URI', () => {
  it('conserva path y query, y deja afuera el fragmento', () => {
    assert.equal(
      buildSameOriginRedirectUri(page),
      'http://localhost:5173/tournaments/3?code=mesa-12&next=https://evil.example/phish',
    )
  })

  it('conserva code o state sueltos', () => {
    assert.equal(
      buildSameOriginRedirectUri('http://localhost:5173/tournaments/3?code=mesa-12'),
      'http://localhost:5173/tournaments/3?code=mesa-12',
    )
    assert.equal(
      buildSameOriginRedirectUri('http://localhost:5173/tournaments/3?state=abierta'),
      'http://localhost:5173/tournaments/3?state=abierta',
    )
    assert.equal(
      buildSameOriginRedirectUri('http://localhost:5173/tournaments/3?error=propio'),
      'http://localhost:5173/tournaments/3?error=propio',
    )
  })

  it('quita solo un callback OAuth real y deja el resto de la query', () => {
    const success =
      'http://localhost:5173/tournaments/3?tab=grupos&code=abc&state=s&session_state=ss&iss=http://localhost:8180/realms/tdm'
    const failure =
      'http://localhost:5173/tournaments/3?tab=grupos&error=access_denied&state=s&error_description=no'

    assert.equal(buildSameOriginRedirectUri(success), 'http://localhost:5173/tournaments/3?tab=grupos')
    assert.equal(buildSameOriginRedirectUri(failure), 'http://localhost:5173/tournaments/3?tab=grupos')
    assert.equal(isOAuthCallbackParams(new URLSearchParams('code=mesa-12')), false)
    assert.equal(isOAuthCallbackParams(new URLSearchParams('code=abc&state=s')), false)
    assert.equal(
      isOAuthCallbackParams(new URLSearchParams('code=abc&state=s&session_state=ss')),
      true,
    )
  })

  it('la raíz lleva barra y el logout queda en el origen', () => {
    assert.equal(buildSameOriginRedirectUri('http://localhost:5173/'), 'http://localhost:5173/')
    assert.equal(buildSameOriginRedirectUri('http://localhost:5173'), 'http://localhost:5173/')
    assert.equal(logoutRedirectUri(page), 'http://localhost:5173')
  })

  it('rechaza otro origen, esquema, credenciales, fragmento fijo y path inseguro', () => {
    assert.throws(
      () => resolveRedirectUri(page, 'https://evil.example/tournaments/3'),
      /otro origen/,
    )
    assert.throws(() => resolveRedirectUri(page, 'javascript:alert(1)'), /http o https/)
    assert.throws(
      () => resolveRedirectUri(page, 'http://user:pass@localhost:5173/tournaments/3'),
      /credenciales/,
    )
    assert.throws(
      () => resolveRedirectUri(page, 'http://localhost:5173/tournaments/3?code=mesa-12#ronda'),
      /fragmento/,
    )
    assert.throws(() => buildSameOriginRedirectUri('http://localhost:5173//evil.example'), /path/)
    assert.throws(() => buildSameOriginRedirectUri('http://localhost:5173/a/../b'), /path/)
    assert.throws(() => buildSameOriginRedirectUri('http://localhost:5173/a/%2e%2e/b'), /path/)
  })

  it('un origen permitido conserva el path y la query de la recarga', () => {
    const current = buildSameOriginRedirectUri(page)

    assert.equal(resolveRedirectUri(page, 'http://localhost:5173'), current)
    assert.equal(resolveRedirectUri(page, 'http://localhost:5173/'), current)
    assert.equal(resolveRedirectUri(page, ''), current)
    assert.equal(resolveRedirectUri(page, '   '), current)
    assert.throws(() => resolveRedirectUri(page, current), /path fijo/)
    assert.throws(() => resolveRedirectUri(page, 'http://localhost:5173/otro'), /path fijo/)
    assert.throws(
      () => resolveRedirectUri(page, 'http://localhost:5173/?code=mesa-12'),
      /query/,
    )
  })
})

describe('Vue Router después del callback', () => {
  it('no espera el replace y solo informa un rechazo que no es de navegación', async () => {
    const calls = []
    const router = {
      replace(location) {
        calls.push(location)
        return Promise.reject(Object.assign(new Error('cancelada'), { type: 8 }))
      },
    }
    const errors = []

    confirmAuthenticatedLocation(router, page, '#ronda', (error) => errors.push(error))
    await new Promise((resolve) => setImmediate(resolve))

    assert.equal(calls.length, 1)
    assert.equal(calls[0].path, '/tournaments/3')
    assert.equal(calls[0].hash, '#ronda')
    assert.equal(calls[0].force, true)
    assert.equal(errors.length, 0)
    assert.equal(isBenignNavigationFailure({ type: 16 }), true)

    const broken = {
      replace() {
        return Promise.reject(new Error('guard'))
      },
    }

    confirmAuthenticatedLocation(broken, page, '', (error) => errors.push(error))
    await new Promise((resolve) => setImmediate(resolve))

    assert.equal(errors.length, 1)
    assert.equal(errors[0].message, 'guard')
  })

  it('confirma path, query y hash de la app, no el hash OAuth', () => {
    const href =
      'http://localhost:5173/tournaments/3?code=mesa-12#code=AUTH&state=s&session_state=ss'
    const location = authenticatedRouterLocation(href, '#ronda')

    assert.equal(location.path, '/tournaments/3')
    assert.deepEqual(location.query, { code: 'mesa-12' })
    assert.equal(location.hash, '#ronda')
    assert.equal(location.force, true)
    assert.equal(authenticatedRouterLocation(href, href.slice(href.indexOf('#'))).hash, '')
  })
})

describe('fragmento del intento', () => {
  it('lo asocia al state, lo devuelve una vez y descarta uno viejo o de otra ruta', () => {
    const storage = memoryStorage()
    const callback = `${page.split('#')[0]}#code=AUTH&state=intento-1&session_state=ss`

    prepareAuthReturn(page, storage)
    prepareAuthReturn(callback, storage)

    assert.equal(consumeAuthReturn(page.split('#')[0], storage), '#ronda')
    assert.equal(storage.getItem(AUTH_RETURN_STORAGE_KEY), null)
    assert.equal(consumeAuthReturn(page.split('#')[0], storage), '')

    prepareAuthReturn(page, storage)
    prepareAuthReturn(
      'http://localhost:5173/players#code=AUTH&state=intento-2&session_state=ss',
      storage,
    )
    assert.equal(consumeAuthReturn('http://localhost:5173/players', storage), '')

    prepareAuthReturn('http://localhost:5173/tournaments/3', storage)
    storage.setItem(
      AUTH_RETURN_STORAGE_KEY,
      JSON.stringify({
        attempt: 'viejo',
        path: '/tournaments/3',
        hash: '#ronda',
        at: Date.now(),
      }),
    )
    assert.equal(consumeAuthReturn('http://localhost:5173/tournaments/3', storage), '')
  })

  it('no restaura un hash vencido ni un callback OAuth', () => {
    const storage = memoryStorage()

    prepareAuthReturn(page, storage)
    const saved = JSON.parse(storage.getItem(AUTH_RETURN_STORAGE_KEY))
    saved.at = Date.now() - 2 * 60 * 60 * 1000
    storage.setItem(AUTH_RETURN_STORAGE_KEY, JSON.stringify(saved))
    prepareAuthReturn(`${page.split('#')[0]}#code=AUTH&state=intento&session_state=ss`, storage)

    assert.equal(consumeAuthReturn(page.split('#')[0], storage), '')
    assert.equal(isSafeAppHash('#code=AUTH&state=s&session_state=ss'), false)
    assert.equal(isSafeAppHash('#//evil.example'), false)
    assert.equal(isSafeAppHash('#http://evil.example'), false)
    assert.equal(isSafeAppHash('#ronda'), true)
  })
})
