import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  countQualifiedStandings,
  defaultGroupMembersOpen,
  groupMembersContext,
  groupMembersSummary,
} from './groupMembersSection.js'

describe('groupMembersSection', () => {
  it('queda desplegada por defecto', () => {
    assert.equal(defaultGroupMembersOpen(), true)
  })

  it('resume participantes y clasificados cuando corresponde', () => {
    assert.equal(
      groupMembersSummary({
        countLabel: '4 jugadores',
        qualifiedCount: 2,
        showQualified: true,
      }),
      '4 jugadores · 2 clasificados',
    )
    assert.equal(
      groupMembersSummary({
        countLabel: '3 equipos',
        qualifiedCount: 2,
        showQualified: false,
      }),
      '3 equipos',
    )
  })

  it('cambia el contexto cuando aparecen posiciones o un desempate pendiente', () => {
    assert.equal(groupMembersContext({ hasStandings: false }), 'members:ok:fresh')
    assert.equal(
      groupMembersContext({ hasStandings: true, requiresManualTiebreak: true }),
      'standings:tiebreak:fresh',
    )
  })

  it('cuenta clasificados y clasificados provisorios', () => {
    assert.equal(
      countQualifiedStandings([
        { qualification: { kind: 'qualified' } },
        { qualification: { kind: 'provisional_qualified' } },
        { qualification: { kind: 'eliminated' } },
      ]),
      2,
    )
  })
})
