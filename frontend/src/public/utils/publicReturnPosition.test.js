import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { publicReturnTarget } from './publicReturnPosition.js'

describe('publicReturnTarget', () => {
  it('repone la posición al volver desde una competencia del mismo torneo', () => {
    assert.deepEqual(
      publicReturnTarget({ scroll: { left: 0, top: 920 }, forward: '/p/abc/competitions/14?modality=singles' }, 'abc'),
      { top: 920, left: 0, competitionId: '14' },
    )
    assert.deepEqual(
      publicReturnTarget({ scroll: { top: 40 }, forward: '/p/abc/competitions/7' }, 'abc'),
      { top: 40, left: 0, competitionId: '7' },
    )
  })

  it('no actúa en una entrada nueva ni desde otro torneo', () => {
    assert.equal(publicReturnTarget(null, 'abc'), null)
    assert.equal(publicReturnTarget({ scroll: null, forward: '/p/abc/competitions/14' }, 'abc'), null)
    assert.equal(publicReturnTarget({ scroll: { top: 10 }, forward: null }, 'abc'), null)
    assert.equal(publicReturnTarget({ scroll: { top: 10 }, forward: '/p/otro/competitions/14' }, 'abc'), null)
    assert.equal(publicReturnTarget({ scroll: { top: 10 }, forward: '/tournaments/14' }, 'abc'), null)
    assert.equal(publicReturnTarget({ scroll: { top: 'x' }, forward: '/p/abc/competitions/14' }, 'abc'), null)
    assert.equal(publicReturnTarget({ scroll: { top: 10 }, forward: '/p/%E0/competitions/14' }, 'abc'), null)
  })
})
