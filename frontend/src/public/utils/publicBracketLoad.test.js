import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { createPublicBracketLoader, isPublicBracketPayload } from './publicBracketLoad.js'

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

const side = (kind, entryId = null) => ({
  kind,
  entry_id: entryId,
  source_slot: null,
  source_role: null,
})

const match = {
  slot: 'main:1:1',
  persistence: 'persisted',
  is_bye: false,
  sides: {
    entry1: side('confirmed', 1),
    entry2: side('confirmed', 2),
  },
}

const bracket = {
  available: true,
  bracket: { size: 4, byes_count: 0, rounds_count: 2 },
  participants: [],
  rounds: [{ number: 1, label: 'Semifinal', matches: [match] }],
  third_place: { mode: 'none', match: null },
}

const unavailable = {
  available: false,
  bracket: null,
  participants: [],
  rounds: [],
  third_place: null,
}

describe('isPublicBracketPayload', () => {
  it('acepta la llave y la ausencia de llave, y rechaza un cuadro vacío o un cruce incompleto', () => {
    assert.equal(isPublicBracketPayload(bracket), true)
    assert.equal(isPublicBracketPayload(unavailable), true)
    assert.equal(isPublicBracketPayload({ ...bracket, rounds: [] }), false)
    assert.equal(isPublicBracketPayload({ ...bracket, rounds: [{ number: 1, label: 'Final', matches: [{}] }] }), false)
    assert.equal(isPublicBracketPayload({ ...unavailable, rounds: null }), false)
    assert.equal(isPublicBracketPayload({ available: false }), false)
  })
})

describe('createPublicBracketLoader', () => {
  it('carga una vez, reutiliza la llave y no trata available false como error', async () => {
    let calls = 0
    const loader = createPublicBracketLoader({
      showBracket: async () => {
        calls += 1

        return calls === 1 ? bracket : unavailable
      },
    })

    const first = await loader.load('abc', '1')
    const second = await loader.load('abc', '1')

    assert.equal(calls, 1)
    assert.equal(first.bracket.rounds[0].label, 'Semifinal')
    assert.equal(second.errorKind, '')
    assert.equal(second.isLoading, false)

    const empty = createPublicBracketLoader({
      showBracket: async () => unavailable,
    })
    const state = await empty.load('abc', '2')

    assert.equal(state.errorKind, '')
    assert.equal(state.bracket.available, false)
  })

  it('no duplica una solicitud en curso', async () => {
    const pending = deferred()
    let calls = 0
    const loader = createPublicBracketLoader({
      showBracket: () => {
        calls += 1

        return pending.promise
      },
    })

    const first = loader.load('abc', '1')
    const duplicate = await loader.load('abc', '1')

    assert.equal(calls, 1)
    assert.equal(duplicate.isLoading, true)
    pending.resolve(bracket)
    await first
    await loader.load('abc', '1')
    assert.equal(calls, 1)
  })

  it('descarta una respuesta tardía al cambiar de competencia o invalidar', async () => {
    const first = deferred()
    const second = deferred()
    let calls = 0
    const seen = []
    const loader = createPublicBracketLoader({
      showBracket: () => {
        calls += 1

        return calls === 1 ? first.promise : second.promise
      },
    })

    const older = loader.load('abc', '1', (state) => seen.push(state.bracket?.rounds?.[0]?.label))
    const newer = loader.load('abc', '2', (state) => seen.push(state.bracket?.rounds?.[0]?.label))

    second.resolve({
      ...bracket,
      rounds: [{ number: 1, label: 'Final', matches: [match] }],
    })
    await newer
    first.resolve(bracket)
    await older

    assert.equal(loader.state.bracket.rounds[0].label, 'Final')
    assert.equal(seen.includes('Semifinal'), false)

    const late = deferred()
    const isolated = createPublicBracketLoader({
      showBracket: () => late.promise,
    })
    const request = isolated.load('abc', '4')

    isolated.invalidate()
    late.resolve(bracket)
    await request

    assert.equal(isolated.state.bracket, null)
  })

  it('reintenta y no convierte un payload roto en llave vacía', async () => {
    let calls = 0
    const loader = createPublicBracketLoader({
      showBracket: async () => {
        calls += 1

        if (calls === 1) {
          throw httpError(500)
        }

        return unavailable
      },
    })

    assert.equal((await loader.load('abc', '1')).errorKind, 'network')
    const empty = await loader.load('abc', '1', () => {}, { force: true })

    assert.equal(empty.errorKind, '')
    assert.equal(empty.bracket.available, false)
    assert.equal(calls, 2)

    const malformed = createPublicBracketLoader({
      showBracket: async () => ({ available: true, participants: [], rounds: [] }),
    })
    const broken = await malformed.load('abc', '1')

    assert.equal(broken.errorKind, 'malformed')
    assert.equal(broken.bracket, null)
  })

  it('distingue 404, 429, 5xx y red', async () => {
    const unavailableLoader = createPublicBracketLoader({
      showBracket: async () => {
        throw httpError(404)
      },
    })
    const limited = createPublicBracketLoader({
      showBracket: async () => {
        throw httpError(429)
      },
    })
    const failed = createPublicBracketLoader({
      showBracket: async () => {
        throw httpError(503)
      },
    })
    const offline = createPublicBracketLoader({
      showBracket: async () => {
        throw new Error('network')
      },
    })

    assert.equal((await unavailableLoader.load('abc', '1')).errorKind, 'unavailable')
    assert.equal(unavailableLoader.state.bracket, null)
    assert.equal((await limited.load('abc', '1')).errorKind, 'rate_limit')
    assert.equal((await failed.load('abc', '1')).errorKind, 'network')
    assert.equal((await offline.load('abc', '1')).errorKind, 'network')
  })
})
