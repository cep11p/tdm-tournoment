import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  isTournamentPublished,
  publicationSummary,
  runPublicationChange,
} from './tournamentPublication.js'

describe('tournamentPublication', () => {
  it('deriva el estado de published_at', () => {
    assert.equal(isTournamentPublished({ published_at: null }), false)
    assert.equal(isTournamentPublished({}), false)
    assert.equal(isTournamentPublished({ published_at: '2026-12-15T12:00:00-03:00' }), true)
    assert.equal(publicationSummary({ published_at: null }), 'No publicado')
    assert.equal(publicationSummary({ published_at: '2026-12-15T12:00:00-03:00' }), 'Publicado')
  })

  it('no aplica el resultado si la solicitud falla', async () => {
    let busy = false
    let applied = 0

    const outcome = await runPublicationChange({
      isBusy: () => busy,
      setBusy: (value) => {
        busy = value
      },
      request: async () => {
        throw new Error('falló')
      },
      apply: () => {
        applied += 1
      },
    })

    assert.equal(outcome.ok, false)
    assert.equal(applied, 0)
    assert.equal(busy, false)
  })

  it('ignora una segunda solicitud mientras la primera sigue en curso', async () => {
    let busy = false
    let calls = 0
    let release
    const gate = new Promise((resolve) => {
      release = resolve
    })

    const first = runPublicationChange({
      isBusy: () => busy,
      setBusy: (value) => {
        busy = value
      },
      request: async () => {
        calls += 1
        await gate
        return { is_published: true, status: 'draft' }
      },
      apply: () => {},
    })

    const second = await runPublicationChange({
      isBusy: () => busy,
      setBusy: (value) => {
        busy = value
      },
      request: async () => {
        calls += 1
        return { is_published: false }
      },
      apply: () => {},
    })

    assert.equal(second.ignored, true)
    release()
    const finished = await first
    assert.equal(finished.ok, true)
    assert.equal(calls, 1)
    assert.equal(busy, false)
  })
})
