import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { createPublicCompetitionLoader } from './publicCompetitionLoad.js'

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

const tournament = { name: 'Copa', public_id: 'abc' }
const singles = { id: 1, name: 'Singles', type: 'singles' }
const doubles = { id: 2, name: 'Dobles', type: 'doubles' }

describe('createPublicCompetitionLoader', () => {
  it('publica el torneo y la competencia cuando ambas consultas responden', async () => {
    const loader = createPublicCompetitionLoader({
      showTournament: async () => tournament,
      showCompetition: async () => singles,
    })

    const state = await loader.load('abc', '1')

    assert.equal(state.tournament.name, 'Copa')
    assert.equal(state.competition.name, 'Singles')
    assert.equal(state.errorKind, '')
    assert.equal(state.isLoading, false)
  })

  it('descarta una respuesta tardía al cambiar de competencia', async () => {
    const firstTournament = deferred()
    const firstCompetition = deferred()
    const secondTournament = deferred()
    const secondCompetition = deferred()
    let tournaments = 0
    let competitions = 0
    const loader = createPublicCompetitionLoader({
      showTournament: () => {
        tournaments += 1
        return tournaments === 1 ? firstTournament.promise : secondTournament.promise
      },
      showCompetition: () => {
        competitions += 1
        return competitions === 1 ? firstCompetition.promise : secondCompetition.promise
      },
    })

    const first = loader.load('abc', '1')
    const second = loader.load('abc', '2')

    secondTournament.resolve(tournament)
    secondCompetition.resolve(doubles)
    await second

    firstTournament.resolve({ name: 'Viejo' })
    firstCompetition.resolve(singles)
    await first

    assert.equal(loader.state.tournament.name, 'Copa')
    assert.equal(loader.state.competition.name, 'Dobles')
    assert.equal(loader.state.competition.id, 2)
  })

  it('distingue torneo no disponible, competencia no disponible, límite y red', async () => {
    const missingTournament = createPublicCompetitionLoader({
      showTournament: async () => {
        throw httpError(404)
      },
      showCompetition: async () => singles,
    })
    const missingCompetition = createPublicCompetitionLoader({
      showTournament: async () => tournament,
      showCompetition: async () => {
        throw httpError(404)
      },
    })
    const limited = createPublicCompetitionLoader({
      showTournament: async () => tournament,
      showCompetition: async () => {
        throw httpError(429)
      },
    })
    const offline = createPublicCompetitionLoader({
      showTournament: async () => tournament,
      showCompetition: async () => {
        throw new Error('network')
      },
    })

    assert.equal((await missingTournament.load('abc', '1')).errorKind, 'unavailable')
    assert.equal(missingTournament.state.tournament, null)
    assert.equal(missingTournament.state.competition, null)

    assert.equal((await missingCompetition.load('abc', '9')).errorKind, 'unavailable_competition')
    assert.equal(missingCompetition.state.tournament.name, 'Copa')
    assert.equal(missingCompetition.state.competition, null)

    assert.equal((await limited.load('abc', '1')).errorKind, 'rate_limit')
    assert.equal(limited.state.tournament.name, 'Copa')
    assert.equal((await offline.load('abc', '1')).errorKind, 'network')
    assert.equal(offline.state.competition, null)
  })

  it('un reintento reemplaza el error cuando la consulta responde', async () => {
    let attempts = 0
    const loader = createPublicCompetitionLoader({
      showTournament: async () => tournament,
      showCompetition: async () => {
        attempts += 1

        if (attempts === 1) {
          throw httpError(500)
        }

        return singles
      },
    })

    assert.equal((await loader.load('abc', '1')).errorKind, 'server')
    const retried = await loader.load('abc', '1')

    assert.equal(retried.errorKind, '')
    assert.equal(retried.competition.name, 'Singles')
    assert.equal(attempts, 2)
  })

  it('distingue un 500 de un error de conexión en el torneo y en la competencia', async () => {
    const tournamentDown = createPublicCompetitionLoader({
      showTournament: async () => {
        throw httpError(500)
      },
      showCompetition: async () => singles,
    })
    const competitionDown = createPublicCompetitionLoader({
      showTournament: async () => tournament,
      showCompetition: async () => {
        throw httpError(503)
      },
    })

    assert.equal((await tournamentDown.load('abc', '1')).errorKind, 'server')
    assert.equal(tournamentDown.state.tournament, null)
    assert.equal((await competitionDown.load('abc', '1')).errorKind, 'server')
    assert.equal(competitionDown.state.tournament.name, 'Copa')
    assert.equal(competitionDown.state.competition, null)
  })

  it('no confunde un payload malformado ni un data nulo con un 404', async () => {
    const nullTournament = createPublicCompetitionLoader({
      showTournament: async () => null,
      showCompetition: async () => singles,
    })
    const nullCompetition = createPublicCompetitionLoader({
      showTournament: async () => tournament,
      showCompetition: async () => null,
    })
    const brokenCompetition = createPublicCompetitionLoader({
      showTournament: async () => tournament,
      showCompetition: async () => ({ id: 'x', name: 'Singles', type: 'team' }),
    })

    assert.equal((await nullTournament.load('abc', '1')).errorKind, 'malformed')
    assert.equal(nullTournament.state.tournament, null)
    assert.equal((await nullCompetition.load('abc', '1')).errorKind, 'malformed')
    assert.equal(nullCompetition.state.tournament.name, 'Copa')
    assert.equal(nullCompetition.state.competition, null)
    assert.equal((await brokenCompetition.load('abc', '1')).errorKind, 'malformed')
  })

  it('invalidate descarta la respuesta en curso', async () => {
    const pending = deferred()
    const seen = []
    const loader = createPublicCompetitionLoader({
      showTournament: async () => tournament,
      showCompetition: () => pending.promise,
    })

    const request = loader.load('abc', '1', (state) => seen.push(state.isLoading))
    loader.invalidate()
    pending.resolve(singles)
    await request

    assert.deepEqual(seen, [true])
  })
})
