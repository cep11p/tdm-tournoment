import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { defaultPublicRound, resolvePublicCompetitionNavigation } from './publicCompetitionDisplay.js'
import {
  emptyPublicCompetitionContext,
  publicGroupsTarget,
  publicKnockoutTarget,
  rememberPublicCompetitionContext,
} from './publicCompetitionContext.js'

const groups = [{ id: 11, name: 'Grupo A' }, { id: 12, name: 'Grupo B' }]
const rounds = [
  { number: 1, matches: [{ status: 'finished' }] },
  { number: 2, matches: [{ status: 'pending' }] },
]
const bracket = { available: true, rounds }

const resolve = (query, extra = {}) => resolvePublicCompetitionNavigation({
  ...query,
  hasGroupStage: true,
  resultsAvailable: false,
  groups: query.section === 'groups' ? groups : null,
  rounds: query.section === 'knockout' ? rounds : null,
  ...extra,
})

describe('contexto temporal de la ficha', () => {
  it('arranca vacío y usa los valores por defecto', () => {
    const context = emptyPublicCompetitionContext()

    assert.equal(publicGroupsTarget(context, groups), '11')
    assert.deepEqual(publicKnockoutTarget(context, bracket), { round: defaultPublicRound(rounds), view: '' })
    assert.notEqual(defaultPublicRound(rounds), '')
  })

  it('recuerda el grupo elegido al volver desde otra sección', () => {
    let context = emptyPublicCompetitionContext()
    context = rememberPublicCompetitionContext(context, resolve({ section: 'groups', group: '12' }))
    context = rememberPublicCompetitionContext(context, resolve({ section: '' }))

    assert.equal(publicGroupsTarget(context, groups), '12')
  })

  it('recuerda ronda y presentación de las eliminatorias', () => {
    let context = emptyPublicCompetitionContext()
    context = rememberPublicCompetitionContext(context, resolve({ section: 'knockout', round: '1', view: 'bracket' }))
    context = rememberPublicCompetitionContext(context, resolve({ section: 'groups', group: '11' }))

    assert.deepEqual(publicKnockoutTarget(context, bracket), { round: '1', view: 'bracket' })
    assert.equal(publicGroupsTarget(context, groups), '11')
  })

  it('vuelve a Por rondas cuando esa fue la última presentación', () => {
    let context = emptyPublicCompetitionContext()
    context = rememberPublicCompetitionContext(context, resolve({ section: 'knockout', round: '1', view: 'bracket' }))
    context = rememberPublicCompetitionContext(context, resolve({ section: 'knockout', round: '1' }))

    assert.deepEqual(publicKnockoutTarget(context, bracket), { round: '1', view: '' })
  })

  it('la URL explícita define lo que se recuerda', () => {
    let context = emptyPublicCompetitionContext()
    context = rememberPublicCompetitionContext(context, resolve({ section: 'groups', group: '12' }))
    context = rememberPublicCompetitionContext(context, resolve({ section: 'groups', group: '11' }))

    assert.equal(publicGroupsTarget(context, groups), '11')
  })

  it('descarta valores recordados que ya no existen', () => {
    const context = {
      group: '99',
      knockout: { round: '7', view: 'bracket' },
    }

    assert.equal(publicGroupsTarget(context, groups), '11')
    assert.deepEqual(publicKnockoutTarget(context, bracket), { round: defaultPublicRound(rounds), view: 'bracket' })
    assert.equal(publicGroupsTarget(context, []), '')
  })

  it('no inventa ronda cuando la llave no está disponible', () => {
    const context = { group: '', knockout: { round: '1', view: 'bracket' } }

    assert.deepEqual(publicKnockoutTarget(context, { available: false }), { round: '', view: 'bracket' })
  })

  it('usa lo recordado si los datos todavía no están cargados', () => {
    const context = { group: '12', knockout: { round: '1', view: '' } }

    assert.equal(publicGroupsTarget(context, null), '12')
    assert.deepEqual(publicKnockoutTarget(context, null), { round: '1', view: '' })
  })

  it('un contexto nuevo por competencia no hereda estado', () => {
    let previous = emptyPublicCompetitionContext()
    previous = rememberPublicCompetitionContext(previous, resolve({ section: 'groups', group: '12' }))
    const next = emptyPublicCompetitionContext()

    assert.equal(publicGroupsTarget(previous, groups), '12')
    assert.equal(publicGroupsTarget(next, groups), '11')
    assert.notEqual(previous, next)
  })
})
