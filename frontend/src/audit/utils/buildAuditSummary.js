const STATUS_LABELS = {
  pending: 'pendiente',
  in_progress: 'partido en curso',
  finished: 'partido finalizado',
}

const FIELD_LABELS = {
  name: 'nombre',
  location: 'ubicación',
  start_date: 'fecha de inicio',
  end_date: 'fecha de fin',
  status: 'estado',
  type: 'tipo',
  format: 'formato',
  category_id: 'categoría',
  category_name: 'nombre de categoría',
  competition_type: 'modalidad',
  season: 'temporada',
  starts_at: 'vigencia desde',
  ends_at: 'vigencia hasta',
  points_per_set: 'puntos por set',
  qualified_per_group: 'clasificados por grupo',
  group_stage_best_of: 'mejor de en grupos',
  knockout_stage_best_of: 'mejor de en eliminatoria',
  semifinal_best_of: 'mejor de en semifinal',
  final_best_of: 'mejor de en final',
  first_name: 'nombre',
  last_name: 'apellido',
  nickname: 'apodo',
  club_id: 'club',
  club_name: 'nombre de club',
  active: 'activo',
  description: 'descripción',
  initial_rating: 'rating inicial',
  method: 'método',
}

const TABLE_TRIGGER_LABELS = {
  resume: 'al reanudar',
  manual_recalculation: 'recálculo manual',
  regeneration: 'tras regenerar grupos',
  table_failure: 'tras falla de mesa',
  group_finished: 'al terminar otro grupo',
  manual: 'tras una acción del organizador',
}

const TABLE_RELEASE_REASON_LABELS = {
  completed: 'grupo finalizado',
  regenerated: 'grupos regenerados',
  table_failure: 'falla de mesa',
}

const TABLE_MOVE_REASON_LABELS = {
  manual: 'traslado manual',
  table_failure: 'por falla de mesa',
}

function tableName(summary) {
  return summary?.playing_table_display_name ?? 'Mesa'
}

function auditGroupName(auditLog) {
  return auditLog?.summary?.group_name ?? auditLog?.context?.group_name ?? 'el grupo'
}

function formatCount(value, singular, plural) {
  if (value === undefined || value === null) {
    return null
  }

  const count = Number(value)

  if (Number.isNaN(count)) {
    return null
  }

  return `${count} ${count === 1 ? singular : plural}`
}

function formatStatus(status) {
  if (!status) {
    return null
  }

  return STATUS_LABELS[status] ?? status
}

function formatChangedFields(fields) {
  if (!Array.isArray(fields) || fields.length === 0) {
    return null
  }

  const labels = fields
    .map((field) => FIELD_LABELS[field] ?? field)
    .filter(Boolean)

  if (labels.length === 0) {
    return 'Se modificaron campos'
  }

  if (labels.length === 1) {
    return `Se modificó ${labels[0]}`
  }

  if (labels.length === 2) {
    return `Se modificaron ${labels[0]} y ${labels[1]}`
  }

  return `Se modificaron ${labels.slice(0, -1).join(', ')} y ${labels[labels.length - 1]}`
}

function ratingSystemName(auditLog) {
  return (
    auditLog?.summary?.rating_system_name
    ?? auditLog?.context?.rating_system_name
    ?? auditLog?.subject?.label
    ?? 'Sistema de rating'
  )
}

function ratingVersionLabel(auditLog) {
  const version = auditLog?.summary?.version ?? auditLog?.context?.version

  if (version === undefined || version === null || version === '') {
    return 'Versión'
  }

  return `Versión ${version}`
}

function displayName(auditLog, fallback = 'Entidad') {
  return (
    auditLog?.summary?.tournament_name
    ?? auditLog?.summary?.competition_name
    ?? auditLog?.summary?.player_name
    ?? auditLog?.summary?.ranking_name
    ?? auditLog?.context?.tournament_name
    ?? auditLog?.context?.competition_name
    ?? auditLog?.context?.player_name
    ?? auditLog?.context?.ranking_name
    ?? auditLog?.subject?.label
    ?? fallback
  )
}

function gameSideName(auditLog, side, summaryKey) {
  const summary = auditLog?.summary ?? {}
  const context = auditLog?.context ?? {}

  return (
    summary[`${summaryKey}_display_name`]
    ?? context[`${summaryKey}_display_name`]
    ?? summary[`${side}_name`]
    ?? context[`${side}_name`]
    ?? null
  )
}

function gameMatchupFromAudit(auditLog) {
  const entry1 =
    gameSideName(auditLog, 'player1', 'entry1')
    ?? auditLog?.summary?.player1_name
    ?? auditLog?.context?.player1_name
    ?? 'Participante 1'
  const entry2 =
    gameSideName(auditLog, 'player2', 'entry2')
    ?? auditLog?.summary?.player2_name
    ?? auditLog?.context?.player2_name
    ?? 'Participante 2'

  return `${entry1} vs. ${entry2}`
}

function gameWinnerNameFromAudit(auditLog, snapshotKey) {
  const snapshot = auditLog?.[snapshotKey] ?? {}

  return (
    snapshot.winner_display_name
    ?? auditLog?.summary?.[`${snapshotKey === 'old' ? 'old' : 'new'}_winner_display_name`]
    ?? snapshot.winner_name
    ?? (snapshot.winner_id ? `Jugador #${snapshot.winner_id}` : null)
    ?? (snapshot.winner_entry_id ? `Participación #${snapshot.winner_entry_id}` : null)
  )
}

export function buildAuditSummary(auditLog) {
  const action = auditLog?.action
  const summary = auditLog?.summary ?? {}

  switch (action) {
    case 'tournament.created': {
      const name = summary.tournament_name ?? displayName(auditLog, 'Torneo')
      return `Torneo "${name}" creado`
    }

    case 'tournament.updated':
      return formatChangedFields(summary.changed_fields) ?? 'Torneo actualizado'

    case 'tournament.closed': {
      const name = summary.tournament_name ?? displayName(auditLog, 'Torneo')
      const completed = formatCount(summary.completed_competitions, 'competencia completada', 'competencias completadas')
      const unused = formatCount(summary.unused_competitions, 'sin actividad', 'sin actividad')
      const games = formatCount(summary.games_count, 'partido', 'partidos')

      const parts = [`Torneo finalizado`, completed, games]

      if (Number(summary.unused_competitions) > 0) {
        parts.push(unused)
      }

      if (name) {
        parts[0] = `Torneo "${name}" finalizado`
      }

      return parts.filter(Boolean).join(' · ')
    }

    case 'tournament.published': {
      const name = summary.tournament_name ?? displayName(auditLog, 'Torneo')
      return `Torneo "${name}" publicado`
    }

    case 'tournament.unpublished': {
      const name = summary.tournament_name ?? displayName(auditLog, 'Torneo')
      return `Torneo "${name}" despublicado`
    }

    case 'competition.created': {
      const name = summary.competition_name ?? displayName(auditLog, 'Competencia')
      return `Competencia "${name}" creada`
    }

    case 'competition.updated':
      return formatChangedFields(summary.changed_fields) ?? 'Competencia actualizada'

    case 'player.created': {
      const name = summary.player_name ?? displayName(auditLog, 'Jugador')
      return `${name} registrado`
    }

    case 'player.updated':
      return formatChangedFields(summary.changed_fields) ?? `${displayName(auditLog, 'Jugador')} actualizado`

    case 'player.deactivated': {
      const name = summary.player_name ?? displayName(auditLog, 'Jugador')
      return `${name} desactivado`
    }

    case 'player.deleted': {
      const name = summary.player_name ?? displayName(auditLog, 'Jugador')
      return `${name} eliminado`
    }

    case 'registration.created': {
      const participantName = summary.display_name ?? summary.player_name ?? 'Participante'
      const competitionName = auditLog?.context?.competition_name ?? 'competencia'
      return `${participantName} inscripto en ${competitionName}`
    }

    case 'registration.bulk_created': {
      const created = formatCount(summary.created_count, 'inscripción creada', 'inscripciones creadas')
      const skipped = formatCount(summary.skipped_count, 'omitida', 'omitidas')

      return [created, skipped ? `${skipped} omitidas` : null].filter(Boolean).join(' · ')
    }

    case 'groups.generated': {
      const parts = [
        formatCount(summary.groups_created, 'grupo creado', 'grupos creados'),
        formatCount(summary.players_assigned, 'jugador asignado', 'jugadores asignados'),
        formatCount(summary.games_created, 'partido', 'partidos'),
      ].filter(Boolean)

      return parts.join(' · ')
    }

    case 'group.created': {
      const name = summary.group_name ?? auditLog?.context?.group_name ?? 'Grupo'
      return `Grupo "${name}" creado`
    }

    case 'group.player_assigned': {
      const participantName =
        summary.display_name ??
        auditLog?.context?.display_name ??
        summary.player_name ??
        auditLog?.context?.player_name ??
        'Participación'
      const groupName = summary.group_name ?? auditLog?.context?.group_name ?? 'grupo'
      return `${participantName} asignado a ${groupName}`
    }

    case 'group.player_removed': {
      const participantName =
        summary.display_name ??
        auditLog?.context?.display_name ??
        summary.player_name ??
        auditLog?.context?.player_name ??
        'Participante'
      const groupName = summary.group_name ?? auditLog?.context?.group_name ?? 'grupo'
      return `${participantName} quitado de ${groupName}`
    }

    case 'group.player_moved': {
      const participantName =
        summary.display_name ??
        auditLog?.context?.display_name ??
        summary.player_name ??
        auditLog?.context?.player_name ??
        'Participante'
      const sourceName =
        summary.source_group_name ??
        auditLog?.context?.source_group_name ??
        'grupo origen'
      const targetName =
        summary.target_group_name ??
        auditLog?.context?.target_group_name ??
        'grupo destino'
      return `${participantName} movido de ${sourceName} a ${targetName}`
    }

    case 'groups.round_robin_generated': {
      const count = summary.games_created ?? summary.games_count
      const formatted = formatCount(count, 'partido de todos contra todos creado', 'partidos de todos contra todos creados')
      return formatted ?? 'Partidos de todos contra todos generados'
    }

    case 'groups.regenerated': {
      const parts = [
        formatCount(summary.groups_removed, 'grupo eliminado', 'grupos eliminados'),
        formatCount(summary.groups_created, 'grupo creado', 'grupos creados'),
        formatCount(summary.players_assigned, 'jugador asignado', 'jugadores asignados'),
      ].filter(Boolean)

      return parts.join(' · ')
    }

    case 'bracket.created': {
      const parts = [
        summary.bracket_size ? `Llave de ${summary.bracket_size}` : null,
        formatCount(summary.byes_count, 'BYE', 'BYEs'),
        formatCount(summary.games_created, 'partido', 'partidos'),
      ].filter(Boolean)

      return parts.join(' · ')
    }

    case 'bracket.round_advanced': {
      const parts = [
        summary.generated_round ? `Ronda ${summary.generated_round}` : null,
        formatCount(summary.games_created, 'partido creado', 'partidos creados'),
        formatCount(summary.players_advanced, 'jugador avanzó', 'jugadores avanzaron'),
      ].filter(Boolean)

      return parts.join(' · ')
    }

    case 'game.created':
      return `Partido ${gameMatchupFromAudit(auditLog)} creado`

    case 'game.deleted':
      return `Partido ${gameMatchupFromAudit(auditLog)} eliminado`

    case 'game.set_recorded': {
      const setNumber = summary.set_number
      const score =
        summary.player1_score !== undefined && summary.player2_score !== undefined
          ? `${summary.player1_score}–${summary.player2_score}`
          : null
      const status = formatStatus(summary.status ?? auditLog?.new?.status)

      const parts = [
        setNumber && score ? `Set ${setNumber}: ${score}` : null,
        status,
      ].filter(Boolean)

      return parts.join(' · ')
    }

    case 'game.result_corrected': {
      const oldWinner =
        gameWinnerNameFromAudit(auditLog, 'old')
        ?? summary.old_winner_display_name
        ?? (summary.old_winner_entry_id ? `Participación #${summary.old_winner_entry_id}` : null)
      const newWinner =
        gameWinnerNameFromAudit(auditLog, 'new')
        ?? summary.new_winner_display_name
        ?? (summary.new_winner_entry_id ? `Participación #${summary.new_winner_entry_id}` : null)
      const beforeCount = summary.sets_count_before ?? auditLog?.old?.sets?.length
      const afterCount = summary.sets_count_after ?? auditLog?.new?.sets?.length

      if (summary.winner_changed && oldWinner && newWinner) {
        const replacement =
          beforeCount !== undefined && afterCount !== undefined
            ? `${beforeCount} sets reemplazados por ${afterCount}`
            : null

        return [`Ganador corregido: ${oldWinner} → ${newWinner}`, replacement].filter(Boolean).join(' · ')
      }

      const updatedCount =
        afterCount !== undefined ? `${afterCount} sets actualizados` : null

      return ['Resultado corregido', 'ganador sin cambios', updatedCount].filter(Boolean).join(' · ')
    }

    case 'groups.player_status_changed': {
      const participantName =
        summary.display_name ??
        auditLog?.context?.display_name ??
        summary.player_name ??
        'Participación'
      const oldStatus = summary.old_status ?? auditLog?.old?.status
      const newStatus = summary.new_status ?? auditLog?.new?.status

      if (oldStatus && newStatus) {
        return `${participantName}: ${oldStatus} → ${newStatus}`
      }

      return participantName
    }

    case 'group.playing_table_assigned': {
      const parts = [
        `${tableName(summary)} asignada a ${auditGroupName(auditLog)}`,
        summary.queue_position ? `turno ${summary.queue_position}` : null,
        TABLE_TRIGGER_LABELS[summary.trigger] ?? null,
        summary.check_in_exception ? 'con habilitación excepcional' : null,
        formatCount(
          Array.isArray(summary.skipped_groups) && summary.skipped_groups.length > 0
            ? summary.skipped_groups.length
            : null,
          'grupo salteado por jugadores ocupados',
          'grupos salteados por jugadores ocupados',
        ),
      ]

      return parts.filter(Boolean).join(' · ')
    }

    case 'group.playing_table_released':
      return [
        `${tableName(summary)} liberada de ${auditGroupName(auditLog)}`,
        TABLE_RELEASE_REASON_LABELS[summary.reason] ?? null,
      ]
        .filter(Boolean)
        .join(' · ')

    case 'group.playing_table_moved': {
      const from = summary.from_playing_table_display_name ?? auditLog?.old?.playing_table_display_name ?? 'otra mesa'
      const to = summary.to_playing_table_display_name ?? auditLog?.new?.playing_table_display_name ?? 'otra mesa'

      return [
        `${auditGroupName(auditLog)}: ${from} → ${to}`,
        TABLE_MOVE_REASON_LABELS[summary.reason] ?? null,
      ]
        .filter(Boolean)
        .join(' · ')
    }

    case 'group.check_in_exception_granted': {
      const missing = Array.isArray(summary.missing_check_ins) ? summary.missing_check_ins.length : null

      return [
        `${auditGroupName(auditLog)} habilitado sin acreditación completa`,
        formatCount(missing || null, 'participante sin acreditar', 'participantes sin acreditar'),
      ]
        .filter(Boolean)
        .join(' · ')
    }

    case 'group.check_in_exception_revoked':
      return [
        `Habilitación excepcional de ${auditGroupName(auditLog)} revocada`,
        summary.trigger === 'group_finished' ? 'el grupo terminó sus partidos' : null,
      ]
        .filter(Boolean)
        .join(' · ')

    case 'tournament.playing_table_failure_reported': {
      const groupName = summary.affected_group_name ?? 'el grupo'
      const outcome = {
        moved: `${groupName} trasladado a otra mesa`,
        queued: `${groupName} volvió a la espera`,
        none: 'sin grupo en la mesa',
      }[summary.outcome]

      return [`${tableName(summary)} fuera de servicio por falla`, outcome].filter(Boolean).join(' · ')
    }

    case 'tournament.table_allocation_paused':
      return 'Asignación de mesas pausada'

    case 'tournament.table_allocation_resumed':
      return [
        'Asignación de mesas reanudada',
        formatCount(summary.assignments_count, 'mesa asignada', 'mesas asignadas'),
      ]
        .filter(Boolean)
        .join(' · ')

    case 'groups.manual_tiebreak_applied': {
      const entryNames = summary.entries?.map((entry) => entry.name).filter(Boolean) ?? []

      const parts = [
        entryNames.length > 0
          ? `orden: ${entryNames.join(', ')}`
          : formatCount(summary.players_reordered, 'participación reordenada', 'participaciones reordenadas'),
        summary.reason_code ? `motivo ${summary.reason_code}` : null,
      ].filter(Boolean)

      return parts.join(' · ')
    }

    case 'ranking.created': {
      const copied = formatCount(summary.rules_copied_count, 'regla copiada', 'reglas copiadas')
      return [`Ranking "${displayName(auditLog, 'Ranking')}" creado`, copied].filter(Boolean).join(' · ')
    }

    case 'ranking.updated':
      return formatChangedFields(summary.changed_fields) ?? 'Ranking actualizado'

    case 'ranking.activated':
      return `Ranking "${displayName(auditLog, 'Ranking')}" activado`

    case 'ranking.deactivated':
      return `Ranking "${displayName(auditLog, 'Ranking')}" desactivado`

    case 'ranking.deleted':
      return `Ranking "${displayName(auditLog, 'Ranking')}" eliminado`

    case 'ranking_rule.created': {
      const name = summary.result_key ?? auditLog?.context?.rule_name ?? 'regla'
      return `Regla "${name}" creada`
    }

    case 'ranking_rule.updated':
      return formatChangedFields(summary.changed_fields) ?? 'Regla de ranking actualizada'

    case 'ranking_rule.deactivated': {
      const name = auditLog?.context?.rule_name ?? summary.result_key ?? 'Regla'
      return `${name} desactivada`
    }

    case 'ranking_rule.deleted': {
      const name = auditLog?.context?.rule_name ?? summary.result_key ?? 'Regla'
      return `${name} eliminada`
    }

    case 'rating_system.created':
      return `Sistema de rating "${ratingSystemName(auditLog)}" creado`

    case 'rating_system.updated':
      return formatChangedFields(summary.changed_fields) ?? 'Sistema de rating actualizado'

    case 'rating_system.activated':
      return `Sistema de rating "${ratingSystemName(auditLog)}" activado`

    case 'rating_system.deactivated':
      return `Sistema de rating "${ratingSystemName(auditLog)}" desactivado`

    case 'rating_version.created':
      return `${ratingVersionLabel(auditLog)} de "${ratingSystemName(auditLog)}" creada`

    case 'rating_version.updated':
      return `${ratingVersionLabel(auditLog)} de "${ratingSystemName(auditLog)}" actualizada`

    case 'rating_version.published':
      return `${ratingVersionLabel(auditLog)} de "${ratingSystemName(auditLog)}" publicada`

    default:
      return ''
  }
}
