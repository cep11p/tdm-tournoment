import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { createPublicGroupsLoader } from './publicGroupsLoad.js'

const httpError = (status) => ({ response: { status } })

function deferred() {
  let resolve
  let reject
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })

  return { promise, resolve, reject }
}

const zone = { id: 8, name: 'Zona norte', participants: [], games: [], standings: { qualified_per_group: 2 } }
const other = { id: 3, name: 'Grupo 27', participants: [], games: [], standings: { qualified_per_group: 2 } }

describe('createPublicGroupsLoader', () => {
  it('carga una vez y reutiliza el agregado de la misma competencia', async () => {
    let calls = 0
    const loader = createPublicGroupsLoader({
      listGroups: async () => {
        calls += 1

        return [zone, other]
      },
    })

    const first = await loader.load('abc', '1')
    const second = await loader.load('abc', '1')

    assert.equal(calls, 1)
    assert.equal(first.groups.length, 2)
    assert.equal(second.groups[1].name, 'Grupo 27')
    assert.equal(second.errorKind, '')
    assert.equal(second.isLoading, false)
  })

  it('no duplica una solicitud en curso y cambia de grupo sin pedir de nuevo', async () => {
    const pending = deferred()
    let calls = 0
    const loader = createPublicGroupsLoader({
      listGroups: () => {
        calls += 1

        return pending.promise
      },
    })

    const first = loader.load('abc', '1')
    const duplicate = await loader.load('abc', '1')

    assert.equal(calls, 1)
    assert.equal(duplicate.isLoading, true)
    pending.resolve([zone])
    await first
    await loader.load('abc', '1')
    assert.equal(calls, 1)
    assert.equal(loader.state.groups[0].id, 8)
  })

  it('descarta una respuesta tardía al cambiar de competencia', async () => {
    const first = deferred()
    const second = deferred()
    let calls = 0
    const seen = []
    const loader = createPublicGroupsLoader({
      listGroups: () => {
        calls += 1

        return calls === 1 ? first.promise : second.promise
      },
    })

    const older = loader.load('abc', '1', (state) => seen.push(state.groups))
    const newer = loader.load('abc', '2', (state) => seen.push(state.groups))

    second.resolve([other])
    await newer
    first.resolve([zone])
    await older

    assert.equal(loader.state.groups[0].name, 'Grupo 27')
    assert.equal(seen.some((groups) => groups?.[0]?.name === 'Zona norte'), false)
  })

  it('descarta un error tardío y la respuesta posterior a invalidar', async () => {
    const failing = deferred()
    const current = deferred()
    let calls = 0
    const errors = []
    const loader = createPublicGroupsLoader({
      listGroups: () => {
        calls += 1

        return calls === 1 ? failing.promise : current.promise
      },
    })

    const older = loader.load('abc', '1', (state) => errors.push(state.errorKind))
    const newer = loader.load('abc', '1', (state) => errors.push(state.errorKind), { force: true })

    current.resolve([zone])
    await newer
    failing.reject(httpError(500))
    await older

    assert.equal(loader.state.errorKind, '')
    assert.equal(loader.state.groups[0].id, 8)
    assert.equal(errors.includes('network'), false)

    const late = deferred()
    calls = 0
    const isolated = createPublicGroupsLoader({
      listGroups: () => {
        calls += 1

        return late.promise
      },
    })
    const dropped = []
    const request = isolated.load('abc', '4', (state) => dropped.push(state.groups))

    isolated.invalidate()
    late.resolve([other])
    await request

    assert.equal(isolated.state.groups, null)
    assert.equal(dropped.some((groups) => groups?.[0]?.name === 'Grupo 27'), false)
  })

  it('reintenta sin tratar el vacío como error ni un payload roto como vacío', async () => {
    let calls = 0
    const loader = createPublicGroupsLoader({
      listGroups: async () => {
        calls += 1

        if (calls === 1) {
          throw httpError(500)
        }

        return []
      },
    })

    assert.equal((await loader.load('abc', '1')).errorKind, 'server')
    const empty = await loader.load('abc', '1', () => {}, { force: true })

    assert.equal(empty.errorKind, '')
    assert.deepEqual(empty.groups, [])
    assert.equal(calls, 2)

    const malformed = createPublicGroupsLoader({
      listGroups: async () => ({ id: 1 }),
    })
    const broken = await malformed.load('abc', '1')

    assert.equal(broken.errorKind, 'malformed')
    assert.equal(broken.groups, null)
    assert.notDeepEqual(broken.groups, [])

    for (const payload of [
      null,
      [{ id: 0, name: 'Grupo A', participants: [], games: [], standings: {} }],
      [{ id: 1, participants: [], games: [], standings: {} }],
      [{ id: 1, name: 'Grupo A', participants: null, games: [], standings: {} }],
      [{ id: 1, name: 'Grupo A', participants: [], games: {}, standings: {} }],
      [{ id: 1, name: 'Grupo A', participants: [], games: [] }],
    ]) {
      const loose = await createPublicGroupsLoader({ listGroups: async () => payload }).load('abc', '1')

      assert.equal(loose.errorKind, 'malformed', JSON.stringify(payload))
      assert.equal(loose.groups, null)
    }
  })

  it('distingue 404, 429, 5xx y red', async () => {
    const unavailable = createPublicGroupsLoader({
      listGroups: async () => {
        throw httpError(404)
      },
    })
    const limited = createPublicGroupsLoader({
      listGroups: async () => {
        throw httpError(429)
      },
    })
    const failed = createPublicGroupsLoader({
      listGroups: async () => {
        throw httpError(503)
      },
    })
    const offline = createPublicGroupsLoader({
      listGroups: async () => {
        throw new Error('network')
      },
    })

    assert.equal((await unavailable.load('abc', '1')).errorKind, 'unavailable')
    assert.equal(unavailable.state.groups, null)
    assert.equal((await limited.load('abc', '1')).errorKind, 'rate_limit')
    assert.equal((await failed.load('abc', '1')).errorKind, 'server')
    assert.equal((await offline.load('abc', '1')).errorKind, 'network')
  })
})
