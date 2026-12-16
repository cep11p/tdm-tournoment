import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { buildAuditSummary } from './buildAuditSummary.js'

describe('resúmenes de sistemas de rating', () => {
  const auditLog = (action, summary = {}, context = {}) => ({
    action,
    summary: { rating_system_name: 'Rating del club', ...summary },
    context,
    subject: { label: 'Rating del club' },
  })

  it('resume la creación', () => {
    assert.equal(
      buildAuditSummary(auditLog('rating_system.created')),
      'Sistema de rating "Rating del club" creado',
    )
  })

  it('resume la modificación con los campos cambiados', () => {
    assert.equal(
      buildAuditSummary(
        auditLog('rating_system.updated', {
          changed_fields: ['name', 'initial_rating', 'method'],
        }),
      ),
      'Se modificaron nombre, rating inicial y método',
    )
  })

  it('resume la activación y la desactivación', () => {
    assert.equal(
      buildAuditSummary(auditLog('rating_system.activated')),
      'Sistema de rating "Rating del club" activado',
    )
    assert.equal(
      buildAuditSummary(auditLog('rating_system.deactivated')),
      'Sistema de rating "Rating del club" desactivado',
    )
  })

  it('usa el contexto cuando el resumen no trae el nombre', () => {
    assert.equal(
      buildAuditSummary({
        action: 'rating_system.created',
        summary: {},
        context: { rating_system_name: 'Copa' },
      }),
      'Sistema de rating "Copa" creado',
    )
  })

  it('resume la creación, edición y publicación de una versión', () => {
    assert.equal(
      buildAuditSummary(auditLog('rating_version.created', { version: 2 })),
      'Versión 2 de "Rating del club" creada',
    )
    assert.equal(
      buildAuditSummary(auditLog('rating_version.updated', { version: 2 })),
      'Versión 2 de "Rating del club" actualizada',
    )
    assert.equal(
      buildAuditSummary(auditLog('rating_version.published', { version: 2 })),
      'Versión 2 de "Rating del club" publicada',
    )
    assert.equal(
      buildAuditSummary({
        action: 'rating_version.published',
        summary: {},
        context: { rating_system_name: 'Copa', version: 1 },
      }).includes('favorite_win'),
      false,
    )
  })

  it('mantiene el resumen de un ranking creado', () => {
    assert.equal(
      buildAuditSummary({
        action: 'ranking.created',
        summary: { ranking_name: 'Singles 2027' },
      }),
      'Ranking "Singles 2027" creado',
    )
  })
})

describe('resúmenes de asignación de mesas', () => {
  const group = { group_id: 12, group_name: 'Grupo A' }

  it('asignación automática, con turno, origen y grupos salteados', () => {
    assert.equal(
      buildAuditSummary({
        action: 'group.playing_table_assigned',
        summary: { ...group, playing_table_display_name: 'Mesa 3', queue_position: 1, trigger: 'automatic', skipped_groups: [] },
      }),
      'Mesa 3 asignada a Grupo A · turno 1',
    )
    assert.equal(
      buildAuditSummary({
        action: 'group.playing_table_assigned',
        summary: {
          ...group,
          playing_table_display_name: 'Mesa 3',
          queue_position: 2,
          trigger: 'resume',
          check_in_exception: true,
          skipped_groups: [{ group_id: 11, group_name: 'Grupo B', busy_player_ids: [7] }],
        },
      }),
      'Mesa 3 asignada a Grupo A · turno 2 · al reanudar · con habilitación excepcional · 1 grupo salteado por jugadores ocupados',
    )
  })

  it('liberación con su motivo', () => {
    assert.equal(
      buildAuditSummary({
        action: 'group.playing_table_released',
        summary: { ...group, playing_table_display_name: 'Mesa 3', reason: 'completed', trigger: 'group_finished' },
      }),
      'Mesa 3 liberada de Grupo A · grupo finalizado',
    )
    assert.equal(
      buildAuditSummary({
        action: 'group.playing_table_released',
        summary: { ...group, playing_table_display_name: 'Mesa 3', reason: 'table_failure' },
      }),
      'Mesa 3 liberada de Grupo A · falla de mesa',
    )
  })

  it('traslado manual y por falla', () => {
    const summary = {
      ...group,
      from_playing_table_display_name: 'Mesa 1',
      to_playing_table_display_name: 'Mesa 4',
    }

    assert.equal(
      buildAuditSummary({ action: 'group.playing_table_moved', summary: { ...summary, reason: 'manual' } }),
      'Grupo A: Mesa 1 → Mesa 4 · traslado manual',
    )
    assert.equal(
      buildAuditSummary({ action: 'group.playing_table_moved', summary: { ...summary, reason: 'table_failure' } }),
      'Grupo A: Mesa 1 → Mesa 4 · por falla de mesa',
    )
  })

  it('habilitación excepcional concedida y revocada', () => {
    assert.equal(
      buildAuditSummary({
        action: 'group.check_in_exception_granted',
        summary: {
          ...group,
          missing_check_ins: [{ competition_entry_id: 1, display_name: 'Luis', player_ids: [9] }],
          disputable_games_count: 2,
        },
      }),
      'Grupo A habilitado sin acreditación completa · 1 participante sin acreditar',
    )
    assert.equal(
      buildAuditSummary({
        action: 'group.check_in_exception_revoked',
        summary: { ...group, trigger: 'manual', was_queued: true, remains_queued: false },
      }),
      'Habilitación excepcional de Grupo A revocada',
    )
    assert.equal(
      buildAuditSummary({
        action: 'group.check_in_exception_revoked',
        summary: { ...group, trigger: 'group_finished' },
      }),
      'Habilitación excepcional de Grupo A revocada · el grupo terminó sus partidos',
    )
  })

  it('falla de mesa según lo que pasó con el grupo', () => {
    const summary = { playing_table_display_name: 'Mesa 2', affected_group_name: 'Grupo A' }

    assert.equal(
      buildAuditSummary({ action: 'tournament.playing_table_failure_reported', summary: { ...summary, outcome: 'moved' } }),
      'Mesa 2 fuera de servicio por falla · Grupo A trasladado a otra mesa',
    )
    assert.equal(
      buildAuditSummary({ action: 'tournament.playing_table_failure_reported', summary: { ...summary, outcome: 'queued' } }),
      'Mesa 2 fuera de servicio por falla · Grupo A volvió a la espera',
    )
    assert.equal(
      buildAuditSummary({
        action: 'tournament.playing_table_failure_reported',
        summary: { playing_table_display_name: 'Mesa 2', affected_group_name: null, outcome: 'none' },
      }),
      'Mesa 2 fuera de servicio por falla · sin grupo en la mesa',
    )
  })

  it('pausa y reanudación', () => {
    assert.equal(
      buildAuditSummary({ action: 'tournament.table_allocation_paused', summary: { tournament_id: 1 } }),
      'Asignación de mesas pausada',
    )
    assert.equal(
      buildAuditSummary({
        action: 'tournament.table_allocation_resumed',
        summary: { tournament_id: 1, assignments_count: 2 },
      }),
      'Asignación de mesas reanudada · 2 mesas asignadas',
    )
  })

  it('resume la publicación del torneo', () => {
    assert.equal(
      buildAuditSummary({
        action: 'tournament.published',
        summary: { tournament_name: 'Apertura' },
      }),
      'Torneo "Apertura" publicado',
    )
    assert.equal(
      buildAuditSummary({
        action: 'tournament.unpublished',
        summary: { tournament_name: 'Apertura' },
      }),
      'Torneo "Apertura" despublicado',
    )
  })
})
