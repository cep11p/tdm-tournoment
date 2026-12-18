import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { PUBLIC_BRACKET_UNAVAILABLE } from './publicBracket.js'
import { isNotPlayed, publicCompetitionProgress, publicEmptyMessage } from './publicCompetitionSummary.js'

const competition = (status, stage = null, hasGroupStage = true) => ({
  status: { code: status },
  stage: stage ? { code: stage } : null,
  format: { has_group_stage: hasGroupStage },
})

const action = (data) => publicCompetitionProgress(data)?.action?.section ?? null

describe('publicCompetitionProgress', () => {
  it('orienta según la etapa publicada', () => {
    assert.equal(action(competition('upcoming', 'group_stage')), 'groups')
    assert.equal(action(competition('in_progress', 'group_stage')), 'groups')
    assert.equal(action(competition('in_progress', 'awaiting_knockout')), 'groups')
    assert.equal(action(competition('in_progress', 'knockout')), 'knockout')
    assert.equal(action(competition('upcoming', 'knockout', false)), 'knockout')
    assert.equal(action(competition('completed')), 'results')
  })

  it('no ofrece acción si no hay nada para consultar', () => {
    const upcoming = publicCompetitionProgress(competition('upcoming'))
    const notPlayed = publicCompetitionProgress(competition('not_played'))

    assert.equal(upcoming.action, null)
    assert.equal(upcoming.message, 'La competencia todavía no comenzó.')
    assert.equal(notPlayed.action, null)
    assert.equal(notPlayed.message, 'Esta competencia no se disputó.')
  })

  it('usa etiquetas de acción en español', () => {
    assert.equal(publicCompetitionProgress(competition('in_progress', 'group_stage')).action.label, 'Ver grupos')
    assert.equal(publicCompetitionProgress(competition('in_progress', 'knockout')).action.label, 'Ver eliminatorias')
    assert.equal(publicCompetitionProgress(competition('completed')).action.label, 'Ver resultados')
  })

  it('no manda a grupos si la competencia no tiene fase de grupos', () => {
    assert.equal(action(competition('in_progress', 'group_stage', false)), null)
  })

  it('no inventa estado para combinaciones desconocidas', () => {
    assert.equal(publicCompetitionProgress(competition('in_progress', 'otra')), null)
    assert.equal(publicCompetitionProgress(competition('completed', 'knockout')), null)
    assert.equal(publicCompetitionProgress(null), null)
    assert.equal(publicCompetitionProgress({}), null)
  })
})

describe('mensajes de competencia no disputada', () => {
  it('detecta el estado no disputada', () => {
    assert.equal(isNotPlayed(competition('not_played')), true)
    assert.equal(isNotPlayed(competition('upcoming')), false)
    assert.equal(isNotPlayed(null), false)
  })

  it('evita hablar de «todavía» cuando no se disputó', () => {
    for (const subject of ['groups', 'games', 'standings', 'bracket']) {
      const message = publicEmptyMessage(subject, true)

      assert.ok(message, subject)
      assert.equal(message.toLowerCase().includes('todavía'), false, subject)
    }
  })

  it('conserva los mensajes vigentes para competencias en curso o próximas', () => {
    assert.equal(publicEmptyMessage('groups'), 'Todavía no hay grupos para consultar.')
    assert.equal(publicEmptyMessage('games'), 'Todavía no hay partidos para consultar.')
    assert.equal(publicEmptyMessage('standings'), 'Todavía no hay posiciones para consultar.')
    assert.equal(publicEmptyMessage('bracket'), PUBLIC_BRACKET_UNAVAILABLE)
    assert.equal(publicEmptyMessage('otro'), '')
  })
})
