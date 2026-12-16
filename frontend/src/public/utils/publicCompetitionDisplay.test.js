import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  activeModality,
  emptyFilterMessage,
  filterCompetitions,
  formatPublicDateRange,
  formatSummary,
  matchFormatLines,
  modalityFilterOptions,
  modalityLabel,
  modalityQueryValue,
  modalitySearch,
  participantCountLabel,
  pointsPerSetLabel,
  publicCompetitionLocation,
  publicStatusBadgeClasses,
  publicTournamentLocation,
  publicTournamentStatusClasses,
  qualifiedPerGroupLabel,
  visibleCategory,
  visibleStageLabel,
} from './publicCompetitionDisplay.js'

const longName = 'Primera categoría singles de verano con nombre extenso para revisar el salto de línea'
const singles = {
  id: 1,
  name: longName,
  type: 'singles',
  participants_count: 2,
  status: { code: 'upcoming', label: 'Próximamente' },
  stage: null,
}
const doubles = {
  id: 2,
  name: 'Dobles',
  type: 'doubles',
  participants_count: 1,
  status: { code: 'in_progress', label: 'En curso' },
  stage: { code: 'group_stage', label: 'Fase de grupos' },
}

describe('presentación pública de competencias', () => {
  it('etiqueta modalidad e inscriptos en singular, plural y cero', () => {
    assert.equal(modalityLabel('singles'), 'Singles')
    assert.equal(modalityLabel('doubles'), 'Dobles')
    assert.equal(participantCountLabel(singles), '2 jugadores inscriptos')
    assert.equal(participantCountLabel({ type: 'singles', participants_count: 1 }), '1 jugador inscripto')
    assert.equal(participantCountLabel({ type: 'singles', participants_count: 0 }), '0 jugadores inscriptos')
    assert.equal(participantCountLabel(doubles), '1 pareja inscripta')
    assert.equal(participantCountLabel({ type: 'doubles', participants_count: 0 }), '0 parejas inscriptas')
    assert.equal(participantCountLabel({ type: 'doubles', participants_count: 3 }), '3 parejas inscriptas')
  })

  it('muestra el estado general y la etapa que envía la API', () => {
    assert.equal(singles.name, longName)
    assert.equal(visibleStageLabel(singles), '')
    assert.equal(visibleStageLabel(doubles), 'Fase de grupos')
    assert.equal(visibleStageLabel({ stage: { code: 'knockout', label: 'Eliminatorias' } }), 'Eliminatorias')
    assert.equal(visibleStageLabel({ stage: { code: 'awaiting_knockout', label: 'Esperando eliminatorias' } }), 'Esperando eliminatorias')
    assert.equal(visibleStageLabel({ status: { code: 'completed', label: 'Finalizada' }, stage: null }), '')

    for (const code of ['upcoming', 'in_progress', 'completed', 'not_played']) {
      assert.match(publicStatusBadgeClasses(code), /dark:/)
    }

    assert.equal(publicStatusBadgeClasses('desconocido'), publicStatusBadgeClasses('upcoming'))
    assert.notEqual(publicStatusBadgeClasses('not_played'), publicStatusBadgeClasses('upcoming'))
    assert.notEqual(publicStatusBadgeClasses('not_played'), publicStatusBadgeClasses('completed'))

    assert.match(publicStatusBadgeClasses('upcoming'), /slate/)
    assert.match(publicStatusBadgeClasses('in_progress'), /sky/)
    assert.match(publicStatusBadgeClasses('completed'), /emerald/)
    assert.match(publicStatusBadgeClasses('not_played'), /zinc/)
    assert.match(publicTournamentStatusClasses('draft'), /dark:/)
    assert.match(publicTournamentStatusClasses('in_progress'), /sky/)
    assert.match(publicTournamentStatusClasses('finished'), /emerald/)
  })

  it('filtra en memoria y oculta el filtro si hay una sola modalidad', () => {
    assert.deepEqual(modalityFilterOptions([singles, doubles]).map((option) => option.value), [
      'all',
      'singles',
      'doubles',
    ])
    assert.deepEqual(modalityFilterOptions([singles]), [])
    assert.deepEqual(
      filterCompetitions([singles, doubles], 'doubles').map((competition) => competition.id),
      [2],
    )
    assert.equal(filterCompetitions([singles, doubles], 'singles').length, 1)
    assert.equal(activeModality([singles], 'doubles'), 'all')
    assert.equal(emptyFilterMessage('singles'), 'No hay competencias de singles.')
    assert.equal(emptyFilterMessage('doubles'), 'No hay competencias de dobles.')
  })

  it('conserva solo modalidades admitidas en la consulta', () => {
    assert.equal(modalityQueryValue('doubles'), 'doubles')
    assert.equal(modalityQueryValue('singles'), 'singles')
    assert.equal(modalityQueryValue('team'), 'all')
    assert.equal(modalityQueryValue(['doubles', 'singles']), 'doubles')
    assert.equal(modalityQueryValue(undefined), 'all')
    assert.deepEqual(modalitySearch('all'), {})
    assert.deepEqual(modalitySearch('team'), {})
    assert.deepEqual(modalitySearch('doubles'), { modality: 'doubles' })
    assert.deepEqual(publicTournamentLocation('abc', 'all'), {
      name: 'public-tournament',
      params: { publicId: 'abc' },
      query: {},
    })
    assert.deepEqual(publicCompetitionLocation('abc', 4, 'singles'), {
      name: 'public-competition',
      params: { publicId: 'abc', competitionId: '4' },
      query: { modality: 'singles' },
    })
    assert.deepEqual(publicCompetitionLocation('abc', 4, 'manual').query, {})
  })

  it('presenta formato y reglas aplicables sin códigos técnicos', () => {
    const groups = {
      name: 'Primera',
      type: 'singles',
      category: 'Mayores',
      format: {
        code: 'groups_knockout',
        label: 'Fase de grupos + eliminatoria',
        has_group_stage: true,
      },
      rules: {
        points_per_set: 11,
        group_stage_best_of: 3,
        qualified_per_group: 2,
        knockout_stage_best_of: 5,
        semifinal_best_of: 5,
        final_best_of: 7,
        third_place_mode: { code: 'playoff', label: 'Partido por tercer puesto' },
      },
    }
    const direct = {
      name: 'Cuadro',
      type: 'doubles',
      category: 'Cuadro',
      format: { code: 'knockout_direct', label: 'Eliminación directa', has_group_stage: false },
      rules: {
        points_per_set: 11,
        group_stage_best_of: 3,
        qualified_per_group: 4,
        knockout_stage_best_of: 5,
        semifinal_best_of: 1,
        final_best_of: 7,
        third_place_mode: { code: 'none', label: 'Sin tercer puesto' },
      },
    }

    assert.equal(visibleCategory(groups), 'Mayores')
    assert.equal(visibleCategory({ name: 'Primera', category: 'primera' }), '')
    assert.equal(visibleCategory({ name: 'Libre', category: null }), '')
    assert.equal(formatSummary(groups), 'Fase de grupos + eliminatoria')
    assert.equal(pointsPerSetLabel(groups), '11 puntos por set')
    assert.equal(pointsPerSetLabel({ rules: { points_per_set: 1 } }), '1 punto por set')
    assert.equal(qualifiedPerGroupLabel(groups), '2 jugadores clasifican por grupo')
    assert.equal(
      qualifiedPerGroupLabel({ ...groups, type: 'doubles', rules: { ...groups.rules, qualified_per_group: 1 } }),
      '1 pareja clasifica por grupo',
    )
    assert.equal(
      qualifiedPerGroupLabel({ ...groups, type: 'doubles' }),
      '2 parejas clasifican por grupo',
    )
    assert.equal(qualifiedPerGroupLabel(direct), '')
    assert.deepEqual(matchFormatLines(groups).map((line) => `${line.phase}: ${line.label}`), [
      'Fase de grupos: Mejor de 3 sets',
      'Eliminatorias: Mejor de 5 sets',
      'Semifinales: Mejor de 5 sets',
      'Final: Mejor de 7 sets',
      'Tercer puesto: Partido por tercer puesto',
    ])
    assert.deepEqual(matchFormatLines(direct).map((line) => line.phase), [
      'Eliminatorias',
      'Semifinales',
      'Final',
      'Tercer puesto',
    ])
    assert.equal(matchFormatLines(direct)[1].label, 'Mejor de 1 set')
    assert.equal(matchFormatLines(direct).some((line) => line.phase === 'Fase de grupos'), false)
  })

  it('formatea el rango de fechas del torneo', () => {
    assert.equal(formatPublicDateRange('2026-08-01', '2026-08-03'), '1 al 3 de agosto de 2026')
    assert.equal(formatPublicDateRange('2026-08-01', '2026-08-01'), '1 de agosto de 2026')
    assert.equal(formatPublicDateRange('2026-08-01', '2026-09-02'), '1 de agosto al 2 de septiembre de 2026')
    assert.equal(formatPublicDateRange('2026-12-30', '2027-01-02'), '30 de diciembre de 2026 al 2 de enero de 2027')
    assert.equal(formatPublicDateRange('2026-08-01', null), '1 de agosto de 2026')
    assert.equal(formatPublicDateRange(null, null), '')
  })
})
