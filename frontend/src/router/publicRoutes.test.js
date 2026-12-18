import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

import { createMemoryHistory, createRouter } from 'vue-router'

import { isPublicRoute } from './publicRoute.js'
import { publicRoutes } from './publicRoutes.js'

const dir = dirname(fileURLToPath(import.meta.url))
const stub = (name) => ({ name, render: () => null })
const components = {
  tournament: stub('Torneo'),
  competition: stub('Competencia'),
  unavailable: stub('NoDisponible'),
}

function router() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      ...publicRoutes(components),
      { path: '/', name: 'dashboard', component: stub('Inicio') },
      { path: '/tournaments', name: 'tournaments', component: stub('Torneos') },
      { path: '/tournaments/:id', name: 'tournament-detail', component: stub('Detalle') },
    ],
  })
}

describe('rutas públicas', () => {
  it('conserva la prioridad de las rutas específicas', () => {
    const resolved = router()

    assert.equal(resolved.resolve('/p/abc').name, 'public-tournament')
    assert.equal(resolved.resolve('/p/abc/competitions/12').name, 'public-competition')
    assert.equal(resolved.resolve('/p/abc/competitions/12?section=knockout').name, 'public-competition')
  })

  it('resuelve direcciones públicas inexistentes sin pedir inicio de sesión', () => {
    const resolved = router()

    for (const path of ['/p', '/p/', '/p/abc/otra', '/p/abc/competitions', '/p/abc/competitions/12/extra']) {
      const route = resolved.resolve(path)

      assert.equal(route.name, 'public-unavailable', path)
      assert.equal(isPublicRoute(route), true, path)
    }
  })

  it('las rutas administrativas siguen protegidas', () => {
    const resolved = router()

    for (const path of ['/', '/tournaments', '/tournaments/4', '/players']) {
      assert.equal(isPublicRoute(resolved.resolve(path)), false, path)
    }
  })

  it('las tres rutas declaran metadata pública explícita', () => {
    for (const route of publicRoutes(components)) {
      assert.deepEqual(route.meta, { public: true, requiresAuth: false }, route.path)
      assert.ok(route.path.startsWith('/p'), route.path)
    }
  })

  it('el enrutador principal usa estas rutas antes que las administrativas', () => {
    const source = readFileSync(join(dir, 'index.js'), 'utf8')
    const publicIndex = source.indexOf('...publicRoutes(')
    const adminIndex = source.indexOf("path: '/'")

    assert.notEqual(publicIndex, -1)
    assert.ok(publicIndex < adminIndex)
    assert.equal(source.includes("path: '/p/"), false)
    assert.equal(source.includes('public: true'), false)
  })
})
