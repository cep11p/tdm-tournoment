import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  activeModality,
  emptyFilterMessage,
  filterCompetitions,
  formatPublicDateRange,
  formatSummary,
  groupHeadline,
  groupParticipantCountLabel,
  groupQualificationLabel,
  groupQueryValue,
  matchFormatLines,
  modalityFilterOptions,
  modalityLabel,
  modalityQueryValue,
  modalitySearch,
  participantCountLabel,
  pointsPerSetLabel,
  defaultPublicRound,
  publicCompetitionLocation,
  publicGroupsLocation,
  publicKnockoutLocation,
  publicResultsLocation,
  publicParticipantBadge,
  publicStatusBadgeClasses,
  publicTournamentLocation,
  publicTournamentStatusClasses,
  qualifiedPerGroupLabel,
  resolvePublicCompetitionNavigation,
  roundQueryValue,
  samePublicCompetitionQuery,
  sectionQueryValue,
  selectedPublicGroup,
  showsGroupSelector,
  showsResultsSection,
  visibleCategory,
  visibleParticipantName,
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

  it('normaliza la sección y el grupo sin perder la modalidad', () => {
    assert.equal(sectionQueryValue(undefined), '')
    assert.equal(sectionQueryValue('summary'), '')
    assert.equal(sectionQueryValue(['groups', 'summary']), 'groups')
    assert.equal(groupQueryValue('15'), '15')
    assert.equal(groupQueryValue(15), '15')
    assert.equal(groupQueryValue('015'), '')
    assert.equal(groupQueryValue('0'), '')
    assert.equal(groupQueryValue(['99', '4']), '99')
    assert.equal(groupQueryValue('4a'), '')

    const summary = resolvePublicCompetitionNavigation({
      modality: 'doubles',
      section: 'resumen',
      group: '15',
      hasGroupStage: true,
    })

    assert.equal(summary.section, '')
    assert.equal(summary.group, '')
    assert.deepEqual(summary.query, { modality: 'doubles' })

    const kept = resolvePublicCompetitionNavigation({
      modality: ['doubles', 'singles'],
      section: ['groups', 'no'],
      group: '15',
      hasGroupStage: true,
    })

    assert.equal(kept.modality, 'doubles')
    assert.equal(kept.section, 'groups')
    assert.equal(kept.group, '15')
    assert.deepEqual(kept.query, { modality: 'doubles', section: 'groups', group: '15' })
    assert.equal(samePublicCompetitionQuery(
      { modality: ['doubles', 'singles'], section: 'groups', group: '15' },
      kept.query,
    ), false)

    const direct = resolvePublicCompetitionNavigation({
      modality: 'singles',
      section: 'groups',
      group: '15',
      hasGroupStage: false,
      groups: [{ id: 15, name: 'Grupo A' }],
    })

    assert.equal(direct.section, '')
    assert.deepEqual(direct.query, { modality: 'singles' })
  })

  it('elige el primer grupo recibido y descarta un id viejo o ausente', () => {
    const groups = [
      { id: 8, name: 'Zona norte' },
      { id: 3, name: 'Grupo 27' },
    ]
    const missing = resolvePublicCompetitionNavigation({
      modality: 'all',
      section: 'groups',
      group: '999',
      hasGroupStage: true,
      groups,
    })
    const stale = resolvePublicCompetitionNavigation({
      section: 'groups',
      group: '015',
      hasGroupStage: true,
      groups,
    })
    const empty = resolvePublicCompetitionNavigation({
      modality: 'singles',
      section: 'groups',
      group: '8',
      hasGroupStage: true,
      groups: [],
    })
    const pending = resolvePublicCompetitionNavigation({
      section: 'groups',
      group: '8',
      hasGroupStage: true,
      groups: null,
    })

    assert.equal(missing.group, '8')
    assert.deepEqual(missing.query, { section: 'groups', group: '8' })
    assert.equal(stale.group, '8')
    assert.equal(empty.section, 'groups')
    assert.equal(empty.group, '')
    assert.deepEqual(empty.query, { modality: 'singles', section: 'groups' })
    assert.equal(pending.group, '8')
    assert.equal(selectedPublicGroup(groups, '999').name, 'Zona norte')
    assert.equal(selectedPublicGroup(groups, '3').name, 'Grupo 27')
    assert.equal(showsGroupSelector(groups), true)
    assert.equal(showsGroupSelector([groups[0]]), false)
    assert.equal(showsGroupSelector([]), false)
    assert.deepEqual(publicGroupsLocation('abc', 4, 'doubles', 8), {
      name: 'public-competition',
      params: { publicId: 'abc', competitionId: '4' },
      query: { modality: 'doubles', section: 'groups', group: '8' },
    })
    assert.deepEqual(publicCompetitionLocation('abc', 4, 'doubles').query, { modality: 'doubles' })
  })

  it('cuenta participantes y partidos y etiqueta solo las bajas', () => {
    const longPair = 'Valentina Fernández del Valle / Martina Alonso de los Ríos'
    const group = {
      id: 4,
      name: 'Zona norte del club con un nombre manual bastante largo',
      participants: [
        { entry_id: 1, display_name: 'Ana García', status: { code: 'active', label: 'Activo' } },
        { entry_id: 2, display_name: 'Beto López', status: { code: 'withdrawn', label: 'Retirado' } },
        { entry_id: 3, display_name: 'Carla Díaz', status: { code: 'disqualified', label: 'Descalificado' } },
      ],
      games: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }, { id: 6 }],
      standings: { qualified_per_group: 2 },
    }
    const many = Array.from({ length: 27 }, (_, index) => ({
      id: index + 1,
      name: index === 26 ? 'Mesa de honor' : `Zona ${index + 1}`,
    }))

    assert.equal(groupParticipantCountLabel(1, 'singles'), '1 jugador')
    assert.equal(groupParticipantCountLabel(0, 'singles'), '0 jugadores')
    assert.equal(groupParticipantCountLabel(2, 'doubles'), '2 parejas')
    assert.equal(groupParticipantCountLabel(1, 'doubles'), '1 pareja')
    assert.equal(groupHeadline(group, 'singles'), '3 jugadores · 6 partidos')
    assert.equal(groupHeadline({ participants: [], games: [] }, 'doubles'), '0 parejas · 0 partidos')
    assert.equal(groupHeadline({ participants: [{}, {}], games: [{}] }, 'doubles'), '2 parejas · 1 partido')
    assert.equal(groupQualificationLabel(2), '2 cupos de clasificación')
    assert.equal(groupQualificationLabel(1), '1 cupo de clasificación')
    assert.equal(groupQualificationLabel(0), '0 cupos de clasificación')
    assert.equal(groupQualificationLabel(null), '')
    assert.equal(publicParticipantBadge(group.participants[0].status), null)
    assert.deepEqual(publicParticipantBadge(group.participants[1].status), { code: 'withdrawn', label: 'Retirado' })
    assert.deepEqual(publicParticipantBadge(group.participants[2].status), { code: 'disqualified', label: 'Descalificado' })
    assert.equal(visibleParticipantName(longPair), longPair)
    assert.equal(visibleParticipantName('  '), '—')
    assert.equal(showsGroupSelector(many), true)
    assert.equal(selectedPublicGroup(many, 'no-existe').name, 'Zona 1')
    assert.equal(selectedPublicGroup(many, '27').name, 'Mesa de honor')
    assert.equal(group.name.includes('nombre manual'), true)
  })

  it('formatea el rango de fechas del torneo', () => {
    assert.equal(formatPublicDateRange('2026-08-01', '2026-08-03'), '1 al 3 de agosto de 2026')
    assert.equal(formatPublicDateRange('2026-08-01', '2026-08-01'), '1 de agosto de 2026')
    assert.equal(formatPublicDateRange('2026-08-01', '2026-09-02'), '1 de agosto al 2 de septiembre de 2026')
    assert.equal(formatPublicDateRange('2026-12-30', '2027-01-02'), '30 de diciembre de 2026 al 2 de enero de 2027')
    assert.equal(formatPublicDateRange('2026-08-01', null), '1 de agosto de 2026')
    assert.equal(formatPublicDateRange(null, null), '')
  })

  it('elige la última ronda persistida y conserva una ronda futura válida', () => {
    const rounds = [
      { number: 1, label: 'Cuartos de final', matches: [{ persistence: 'persisted' }] },
      { number: 2, label: 'Semifinal', matches: [{ persistence: 'projected' }] },
      { number: 3, label: 'Final', matches: [{ persistence: 'projected' }] },
    ]

    assert.equal(sectionQueryValue('knockout'), 'knockout')
    assert.equal(sectionQueryValue(['knockout', 'groups']), 'knockout')
    assert.equal(roundQueryValue('2'), '2')
    assert.equal(roundQueryValue(2), '2')
    assert.equal(roundQueryValue('02'), '')
    assert.equal(roundQueryValue(['3', '1']), '3')
    assert.equal(defaultPublicRound(rounds), '1')
    assert.equal(defaultPublicRound([
      { number: 1, matches: [{ persistence: 'persisted' }] },
      { number: 2, matches: [{ persistence: 'persisted' }, { persistence: 'projected' }] },
    ]), '2')
    assert.equal(defaultPublicRound([{ number: 4, matches: [{ persistence: 'projected' }] }]), '4')
    assert.equal(defaultPublicRound([]), '')

    const future = resolvePublicCompetitionNavigation({
      modality: 'doubles',
      section: 'knockout',
      round: '3',
      group: '15',
      hasGroupStage: false,
      rounds,
    })
    const missing = resolvePublicCompetitionNavigation({
      section: ['knockout', 'groups'],
      round: ['99', '1'],
      hasGroupStage: true,
      rounds,
    })
    const pending = resolvePublicCompetitionNavigation({
      modality: ['singles', 'doubles'],
      section: 'knockout',
      round: '3',
      rounds: null,
    })
    const empty = resolvePublicCompetitionNavigation({
      section: 'knockout',
      round: '2',
      rounds: [],
    })
    const groups = resolvePublicCompetitionNavigation({
      modality: 'singles',
      section: 'groups',
      group: '8',
      round: '2',
      hasGroupStage: true,
      groups: [{ id: 8, name: 'Grupo A' }],
      rounds,
    })

    assert.equal(future.section, 'knockout')
    assert.equal(future.round, '3')
    assert.equal(future.group, '')
    assert.equal(future.view, '')
    assert.deepEqual(future.query, { modality: 'doubles', section: 'knockout', round: '3' })
    assert.equal(missing.round, '1')
    assert.deepEqual(missing.query, { section: 'knockout', round: '1' })
    assert.equal(pending.round, '3')
    assert.equal(pending.modality, 'singles')
    assert.equal(empty.round, '')
    assert.deepEqual(empty.query, { section: 'knockout' })
    assert.equal(groups.section, 'groups')
    assert.equal(groups.round, '')
    assert.deepEqual(groups.query, { modality: 'singles', section: 'groups', group: '8' })
    assert.equal(samePublicCompetitionQuery(
      { modality: 'doubles', section: 'knockout', round: ['3', '1'] },
      future.query,
    ), false)
    assert.deepEqual(publicKnockoutLocation('abc', 4, 'doubles', 3), {
      name: 'public-competition',
      params: { publicId: 'abc', competitionId: '4' },
      query: { modality: 'doubles', section: 'knockout', round: '3' },
    })
    assert.deepEqual(publicKnockoutLocation('abc', 4, 'all', ''), {
      name: 'public-competition',
      params: { publicId: 'abc', competitionId: '4' },
      query: { section: 'knockout' },
    })

    const graphic = resolvePublicCompetitionNavigation({
      modality: 'doubles',
      section: 'knockout',
      round: '3',
      view: 'bracket',
      rounds,
    })
    const dropped = resolvePublicCompetitionNavigation({
      section: 'groups',
      group: '8',
      view: 'bracket',
      round: '3',
      hasGroupStage: true,
      groups: [{ id: 8, name: 'Grupo A' }],
    })
    const unknown = resolvePublicCompetitionNavigation({
      section: 'knockout',
      round: '3',
      view: 'tree',
      rounds,
    })

    assert.equal(graphic.view, 'bracket')
    assert.equal(graphic.round, '3')
    assert.deepEqual(graphic.query, { modality: 'doubles', section: 'knockout', round: '3', view: 'bracket' })
    assert.equal(dropped.view, '')
    assert.equal(dropped.query.view, undefined)
    assert.equal(unknown.view, '')
    assert.equal(unknown.query.view, undefined)
    assert.deepEqual(publicKnockoutLocation('abc', 4, 'singles', 2, 'bracket'), {
      name: 'public-competition',
      params: { publicId: 'abc', competitionId: '4' },
      query: { modality: 'singles', section: 'knockout', round: '2', view: 'bracket' },
    })
  })

  it('abre resultados solo en una competencia finalizada y limpia la consulta de otras secciones', () => {
    assert.equal(sectionQueryValue('results'), 'results')
    assert.equal(sectionQueryValue(['results', 'groups']), 'results')
    assert.equal(showsResultsSection({ status: { code: 'completed' }, type: 'singles' }), true)
    assert.equal(showsResultsSection({ status: { code: 'completed' }, type: 'doubles' }), true)
    assert.equal(showsResultsSection({ status: { code: 'in_progress' }, format: { has_group_stage: true } }), false)
    assert.equal(showsResultsSection({ status: { code: 'in_progress' }, format: { has_group_stage: false } }), false)
    assert.equal(showsResultsSection(null), false)

    const direct = resolvePublicCompetitionNavigation({
      modality: 'singles',
      section: 'results',
      group: '8',
      round: '2',
      view: 'bracket',
      hasGroupStage: false,
      resultsAvailable: true,
    })
    const groups = resolvePublicCompetitionNavigation({
      modality: 'doubles',
      section: 'results',
      group: '8',
      round: '3',
      view: 'bracket',
      hasGroupStage: true,
      resultsAvailable: true,
    })
    const pending = resolvePublicCompetitionNavigation({
      modality: 'singles',
      section: 'results',
      group: '8',
      round: '2',
      view: 'bracket',
      hasGroupStage: true,
      resultsAvailable: false,
    })
    const kept = resolvePublicCompetitionNavigation({
      modality: 'doubles',
      section: 'groups',
      group: '8',
      hasGroupStage: true,
      resultsAvailable: true,
    })

    assert.equal(direct.section, 'results')
    assert.equal(direct.group, '')
    assert.equal(direct.round, '')
    assert.equal(direct.view, '')
    assert.deepEqual(direct.query, { modality: 'singles', section: 'results' })
    assert.deepEqual(groups.query, { modality: 'doubles', section: 'results' })
    assert.equal(pending.section, '')
    assert.deepEqual(pending.query, { modality: 'singles' })
    assert.deepEqual(kept.query, { modality: 'doubles', section: 'groups', group: '8' })
    assert.deepEqual(publicResultsLocation('abc', 4, 'doubles'), {
      name: 'public-competition',
      params: { publicId: 'abc', competitionId: '4' },
      query: { modality: 'doubles', section: 'results' },
    })
  })
})
