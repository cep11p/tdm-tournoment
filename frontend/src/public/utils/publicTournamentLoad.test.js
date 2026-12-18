import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { createPublicTournamentLoader, publicTournamentLoadError } from './publicTournamentLoad.js'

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

describe('publicTournamentLoadError', () => {
  it('trata 404 y 401 como torneo no disponible', () => {
    assert.equal(publicTournamentLoadError({ response: { status: 404 } }), 'unavailable')
    assert.equal(publicTournamentLoadError({ response: { status: 401 } }), 'unavailable')
  })

  it('distingue el límite de solicitudes, el error del servidor y la falta de conexión', () => {
    assert.equal(publicTournamentLoadError({ response: { status: 429 } }), 'rate_limit')
    assert.equal(publicTournamentLoadError(new Error('network')), 'network')
    assert.equal(publicTournamentLoadError({ code: 'ECONNABORTED' }), 'network')
    assert.equal(publicTournamentLoadError({ response: { status: 500 } }), 'server')
    assert.equal(publicTournamentLoadError({ response: { status: 503 } }), 'server')
  })
})

describe('createPublicTournamentLoader', () => {
  it('publica el torneo y las competencias cuando ambas consultas responden', async () => {
    const loader = createPublicTournamentLoader({
      show: async () => ({ name: 'Copa' }),
      listCompetitions: async () => [{ id: 1, name: 'Singles', type: 'singles' }],
    })

    const state = await loader.load('publico')

    assert.equal(state.tournament.name, 'Copa')
    assert.equal(state.competitions.length, 1)
    assert.equal(state.errorKind, '')
    assert.equal(state.isLoadingTournament, false)
    assert.equal(state.isLoadingCompetitions, false)
  })

  it('no aplica una respuesta tardía sobre una consulta posterior', async () => {
    const firstTournament = deferred()
    const firstCompetitions = deferred()
    const secondTournament = deferred()
    const secondCompetitions = deferred()
    let shows = 0
    let lists = 0
    const loader = createPublicTournamentLoader({
      show: () => {
        shows += 1
        return shows === 1 ? firstTournament.promise : secondTournament.promise
      },
      listCompetitions: () => {
        lists += 1
        return lists === 1 ? firstCompetitions.promise : secondCompetitions.promise
      },
    })

    const first = loader.load('primero')
    const second = loader.load('segundo')

    secondTournament.resolve({ name: 'Segundo' })
    secondCompetitions.resolve([{ id: 2, name: 'Dobles', type: 'doubles' }])
    await second

    firstTournament.resolve({ name: 'Primero' })
    firstCompetitions.resolve([{ id: 1, name: 'Singles', type: 'singles' }])
    await first

    assert.equal(loader.state.tournament.name, 'Segundo')
    assert.deepEqual(
      loader.state.competitions.map((competition) => competition.name),
      ['Dobles'],
    )
  })

  it('oculta el torneo si las competencias indican que ya no está publicado', async () => {
    const loader = createPublicTournamentLoader({
      show: async () => ({ name: 'Copa' }),
      listCompetitions: async () => {
        throw httpError(404)
      },
    })

    const state = await loader.load('publico')

    assert.equal(state.tournament, null)
    assert.deepEqual(state.competitions, [])
    assert.equal(state.errorKind, 'unavailable')
  })

  it('conserva el torneo si falla solo el listado por servidor, conexión o límite', async () => {
    const server = createPublicTournamentLoader({
      show: async () => ({ name: 'Copa' }),
      listCompetitions: async () => {
        throw httpError(500)
      },
    })
    const network = createPublicTournamentLoader({
      show: async () => ({ name: 'Copa' }),
      listCompetitions: async () => {
        throw new Error('network')
      },
    })
    const limited = createPublicTournamentLoader({
      show: async () => ({ name: 'Copa' }),
      listCompetitions: async () => {
        throw httpError(429)
      },
    })

    assert.equal((await server.load('publico')).errorKind, 'server')
    assert.equal(server.state.tournament.name, 'Copa')
    assert.equal((await network.load('publico')).errorKind, 'network')
    assert.equal(network.state.tournament.name, 'Copa')
    assert.equal((await limited.load('publico')).errorKind, 'rate_limit')
    assert.equal(limited.state.tournament.name, 'Copa')
  })

  it('ignora competencias que llegan después de un torneo no disponible', async () => {
    let resolveList
    const loader = createPublicTournamentLoader({
      show: async () => {
        throw httpError(404)
      },
      listCompetitions: () =>
        new Promise((resolve) => {
          resolveList = resolve
        }),
    })

    const state = await loader.load('publico')
    resolveList([{ id: 1, name: 'Tarde', type: 'singles' }])
    await Promise.resolve()

    assert.equal(state.tournament, null)
    assert.deepEqual(loader.state.competitions, [])
    assert.equal(loader.state.errorKind, 'unavailable')
  })

  it('no deja una promesa rechazada sin manejar si el torneo falla antes que el listado', async () => {
    const unhandled = []
    const record = (reason) => unhandled.push(reason)
    process.on('unhandledRejection', record)

    try {
      const list = deferred()
      const loader = createPublicTournamentLoader({
        show: async () => {
          throw httpError(500)
        },
        listCompetitions: () => list.promise,
      })

      const state = await loader.load('publico')
      list.reject(httpError(500))
      await new Promise((resolve) => setTimeout(resolve, 20))

      assert.equal(state.errorKind, 'server')
      assert.deepEqual(loader.state.competitions, [])
      assert.deepEqual(unhandled, [])
    } finally {
      process.off('unhandledRejection', record)
    }
  })

  it('no convierte un listado malformado en una lista vacía', async () => {
    const notArray = createPublicTournamentLoader({
      show: async () => ({ name: 'Copa' }),
      listCompetitions: async () => ({ data: [] }),
    })
    const brokenItem = createPublicTournamentLoader({
      show: async () => ({ name: 'Copa' }),
      listCompetitions: async () => [{ id: 1, name: 'Singles' }, { name: 'Sin id' }],
    })
    const empty = createPublicTournamentLoader({
      show: async () => ({ name: 'Copa' }),
      listCompetitions: async () => [],
    })

    assert.equal((await notArray.load('publico')).errorKind, 'malformed')
    assert.equal(notArray.state.tournament.name, 'Copa')
    assert.equal((await brokenItem.load('publico')).errorKind, 'malformed')
    assert.deepEqual(brokenItem.state.competitions, [])

    const valid = await empty.load('publico')

    assert.equal(valid.errorKind, '')
    assert.deepEqual(valid.competitions, [])
  })

  it('no trata un data nulo del torneo como un torneo inexistente', async () => {
    const loader = createPublicTournamentLoader({
      show: async () => null,
      listCompetitions: async () => [],
    })

    const state = await loader.load('publico')

    assert.equal(state.errorKind, 'malformed')
    assert.equal(state.tournament, null)
    assert.equal(state.isLoadingCompetitions, false)
  })
})
