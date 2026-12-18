import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { createPublicResultsLoader } from './publicResultsLoad.js'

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

const closed = {
  available: false,
  third_place_mode: null,
  participants: [],
  podium: null,
  standings: [],
}

const ready = {
  available: true,
  third_place_mode: { code: 'none', label: 'Sin tercer puesto' },
  participants: [
    { entry_id: 1, display_name: 'Ana López' },
    { entry_id: 2, display_name: 'Bruno Díaz' },
  ],
  podium: {
    champion_entry_id: 1,
    runner_up_entry_id: 2,
    third_place_entry_ids: [],
    fourth_place_entry_id: null,
  },
  standings: [
    { entry_id: 1, position: 1, position_range_end: 1, tied: false },
    { entry_id: 2, position: 2, position_range_end: 2, tied: false },
  ],
}

describe('createPublicResultsLoader', () => {
  it('consulta una vez y reutiliza el resultado de la misma competencia', async () => {
    let calls = 0
    const loader = createPublicResultsLoader({
      showResults: async () => {
        calls += 1

        return ready
      },
    })

    const first = await loader.load('abc', '1')
    const second = await loader.load('abc', '1')

    assert.equal(calls, 1)
    assert.equal(first.results.podium.champion_entry_id, 1)
    assert.equal(second.errorKind, '')
    assert.equal(second.isLoading, false)
  })

  it('no duplica una solicitud en curso', async () => {
    const pending = deferred()
    let calls = 0
    const loader = createPublicResultsLoader({
      showResults: () => {
        calls += 1

        return pending.promise
      },
    })

    const first = loader.load('abc', '1')
    const duplicate = await loader.load('abc', '1')

    assert.equal(calls, 1)
    assert.equal(duplicate.isLoading, true)
    pending.resolve(ready)
    await first
    await loader.load('abc', '1')
    assert.equal(calls, 1)
  })

  it('descarta una respuesta tardía al cambiar de competencia o de torneo', async () => {
    const first = deferred()
    const second = deferred()
    let calls = 0
    const seen = []
    const loader = createPublicResultsLoader({
      showResults: () => {
        calls += 1

        return calls === 1 ? first.promise : second.promise
      },
    })

    const older = loader.load('abc', '1', (state) => seen.push(state.results?.available))
    const newer = loader.load('otro', '1', (state) => seen.push(state.results?.available))

    second.resolve(ready)
    await newer
    first.resolve(closed)
    await older

    assert.equal(loader.state.results.available, true)
    assert.equal(seen.includes(false), false)
  })

  it('descarta la respuesta posterior a invalidar', async () => {
    const late = deferred()
    const dropped = []
    const loader = createPublicResultsLoader({
      showResults: () => late.promise,
    })
    const request = loader.load('abc', '4', (state) => dropped.push(state.results))

    loader.invalidate()
    late.resolve(ready)
    await request

    assert.equal(loader.state.results, null)
    assert.equal(dropped.some((results) => results?.available === true), false)
  })

  it('reintenta y distingue indisponible, 429, 500, red y payload roto', async () => {
    let calls = 0
    const loader = createPublicResultsLoader({
      showResults: async () => {
        calls += 1

        if (calls === 1) {
          throw httpError(500)
        }

        return ready
      },
    })

    assert.equal((await loader.load('abc', '1')).errorKind, 'server')
    assert.equal((await loader.load('abc', '1', () => {}, { force: true })).results.available, true)
    assert.equal(calls, 2)

    const unavailable = await createPublicResultsLoader({
      showResults: async () => {
        throw httpError(404)
      },
    }).load('abc', '1')
    const limited = await createPublicResultsLoader({
      showResults: async () => {
        throw httpError(429)
      },
    }).load('abc', '1')
    const offline = await createPublicResultsLoader({
      showResults: async () => {
        throw new Error('offline')
      },
    }).load('abc', '1')
    const malformed = await createPublicResultsLoader({
      showResults: async () => ({ available: true, participants: [], standings: [] }),
    }).load('abc', '1')
    const pending = await createPublicResultsLoader({
      showResults: async () => closed,
    }).load('abc', '1')

    assert.equal(unavailable.errorKind, 'unavailable')
    assert.equal(unavailable.results, null)
    assert.equal(limited.errorKind, 'rate_limit')
    assert.equal(offline.errorKind, 'network')
    assert.equal(malformed.errorKind, 'malformed')
    assert.equal(malformed.results, null)
    assert.equal(pending.errorKind, '')
    assert.equal(pending.results.available, false)
    assert.equal(pending.results.podium, null)
  })
})
