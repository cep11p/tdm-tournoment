<?php

namespace App\Enums;

enum AuditAction: string
{
    case TOURNAMENT_CREATED = 'tournament.created';
    case TOURNAMENT_UPDATED = 'tournament.updated';
    case TOURNAMENT_CLOSED = 'tournament.closed';
    case TOURNAMENT_PUBLISHED = 'tournament.published';
    case TOURNAMENT_UNPUBLISHED = 'tournament.unpublished';
    case TOURNAMENT_PLAYING_TABLE_FAILURE_REPORTED = 'tournament.playing_table_failure_reported';
    case TOURNAMENT_TABLE_ALLOCATION_PAUSED = 'tournament.table_allocation_paused';
    case TOURNAMENT_TABLE_ALLOCATION_RESUMED = 'tournament.table_allocation_resumed';
    case COMPETITION_CREATED = 'competition.created';
    case COMPETITION_UPDATED = 'competition.updated';
    case PLAYER_CREATED = 'player.created';
    case PLAYER_UPDATED = 'player.updated';
    case PLAYER_DEACTIVATED = 'player.deactivated';
    case PLAYER_DELETED = 'player.deleted';
    case REGISTRATION_CREATED = 'registration.created';
    case REGISTRATION_DELETED = 'registration.deleted';
    case REGISTRATION_BULK_CREATED = 'registration.bulk_created';
    case GROUPS_GENERATED = 'groups.generated';
    case GROUP_CREATED = 'group.created';
    case GROUP_PLAYER_ASSIGNED = 'group.player_assigned';
    case GROUP_PLAYER_REMOVED = 'group.player_removed';
    case GROUP_PLAYER_MOVED = 'group.player_moved';
    case GROUPS_ROUND_ROBIN_GENERATED = 'groups.round_robin_generated';
    case GROUPS_REGENERATED = 'groups.regenerated';
    case BRACKET_CREATED = 'bracket.created';
    case BRACKET_ROUND_ADVANCED = 'bracket.round_advanced';
    case GAME_CREATED = 'game.created';
    case GAME_DELETED = 'game.deleted';
    case GAME_SET_RECORDED = 'game.set_recorded';
    case GAME_RESULT_CORRECTED = 'game.result_corrected';
    case GROUP_PLAYER_STATUS_CHANGED = 'groups.player_status_changed';
    case GROUP_MANUAL_TIEBREAK_APPLIED = 'groups.manual_tiebreak_applied';
    case GROUP_PLAYING_TABLE_RELEASED = 'group.playing_table_released';
    case GROUP_PLAYING_TABLE_ASSIGNED = 'group.playing_table_assigned';
    case GROUP_PLAYING_TABLE_MOVED = 'group.playing_table_moved';
    case GROUP_CHECK_IN_EXCEPTION_GRANTED = 'group.check_in_exception_granted';
    case GROUP_CHECK_IN_EXCEPTION_REVOKED = 'group.check_in_exception_revoked';
    case TEAM_TIE_GAME_LINEUP_UPDATED = 'team_tie_game.lineup_updated';
    case TEAM_TIE_FINISHED = 'team_tie.finished';
    case TEAM_TIE_REOPENED = 'team_tie.reopened';
    case TEAM_TIE_RESULT_CHANGED = 'team_tie.result_changed';
    case RANKING_CREATED = 'ranking.created';
    case RANKING_UPDATED = 'ranking.updated';
    case RANKING_ACTIVATED = 'ranking.activated';
    case RANKING_DEACTIVATED = 'ranking.deactivated';
    case RANKING_DELETED = 'ranking.deleted';
    case RANKING_RULE_CREATED = 'ranking_rule.created';
    case RANKING_RULE_UPDATED = 'ranking_rule.updated';
    case RANKING_RULE_DEACTIVATED = 'ranking_rule.deactivated';
    case RANKING_RULE_DELETED = 'ranking_rule.deleted';
    case RATING_SYSTEM_CREATED = 'rating_system.created';
    case RATING_SYSTEM_UPDATED = 'rating_system.updated';
    case RATING_SYSTEM_ACTIVATED = 'rating_system.activated';
    case RATING_SYSTEM_DEACTIVATED = 'rating_system.deactivated';
    case RATING_VERSION_CREATED = 'rating_version.created';
    case RATING_VERSION_UPDATED = 'rating_version.updated';
    case RATING_VERSION_PUBLISHED = 'rating_version.published';

    public function label(): string
    {
        return match ($this) {
            self::TOURNAMENT_CREATED => 'Creación de torneo',
            self::TOURNAMENT_UPDATED => 'Actualización de torneo',
            self::TOURNAMENT_CLOSED => 'Cierre de torneo',
            self::TOURNAMENT_PUBLISHED => 'Publicación de torneo',
            self::TOURNAMENT_UNPUBLISHED => 'Despublicación de torneo',
            self::TOURNAMENT_PLAYING_TABLE_FAILURE_REPORTED => 'Falla de mesa',
            self::TOURNAMENT_TABLE_ALLOCATION_PAUSED => 'Pausa de asignación de mesas',
            self::TOURNAMENT_TABLE_ALLOCATION_RESUMED => 'Reanudación de asignación de mesas',
            self::COMPETITION_CREATED => 'Creación de competencia',
            self::COMPETITION_UPDATED => 'Actualización de competencia',
            self::PLAYER_CREATED => 'Creación de jugador',
            self::PLAYER_UPDATED => 'Actualización de jugador',
            self::PLAYER_DEACTIVATED => 'Desactivación de jugador',
            self::PLAYER_DELETED => 'Eliminación de jugador',
            self::REGISTRATION_CREATED => 'Inscripción de jugador',
            self::REGISTRATION_DELETED => 'Eliminación de inscripción',
            self::REGISTRATION_BULK_CREATED => 'Inscripción masiva',
            self::GROUPS_GENERATED => 'Generación de grupos',
            self::GROUP_CREATED => 'Creación de grupo',
            self::GROUP_PLAYER_ASSIGNED => 'Asignación de jugador a grupo',
            self::GROUP_PLAYER_REMOVED => 'Quitar jugador de grupo',
            self::GROUP_PLAYER_MOVED => 'Mover jugador de grupo',
            self::GROUPS_ROUND_ROBIN_GENERATED => 'Generación de todos contra todos',
            self::GROUPS_REGENERATED => 'Regeneración de grupos',
            self::BRACKET_CREATED => 'Generación de llave',
            self::BRACKET_ROUND_ADVANCED => 'Avance de ronda',
            self::GAME_CREATED => 'Creación de partido',
            self::GAME_DELETED => 'Eliminación de partido',
            self::GAME_SET_RECORDED => 'Registro de set',
            self::GAME_RESULT_CORRECTED => 'Corrección de resultado',
            self::GROUP_PLAYER_STATUS_CHANGED => 'Cambio de estado de jugador',
            self::GROUP_MANUAL_TIEBREAK_APPLIED => 'Desempate manual',
            self::GROUP_PLAYING_TABLE_RELEASED => 'Liberación de mesa de grupo',
            self::GROUP_PLAYING_TABLE_ASSIGNED => 'Asignación de mesa a grupo',
            self::GROUP_PLAYING_TABLE_MOVED => 'Traslado de grupo de mesa',
            self::GROUP_CHECK_IN_EXCEPTION_GRANTED => 'Habilitación excepcional de grupo',
            self::GROUP_CHECK_IN_EXCEPTION_REVOKED => 'Revocación de habilitación excepcional',
            self::TEAM_TIE_GAME_LINEUP_UPDATED => 'Actualización de lineup',
            self::TEAM_TIE_FINISHED => 'Enfrentamiento finalizado',
            self::TEAM_TIE_REOPENED => 'Enfrentamiento reabierto',
            self::TEAM_TIE_RESULT_CHANGED => 'Cambio de ganador del enfrentamiento',
            self::RANKING_CREATED => 'Creación de ranking',
            self::RANKING_UPDATED => 'Actualización de ranking',
            self::RANKING_ACTIVATED => 'Activación de ranking',
            self::RANKING_DEACTIVATED => 'Desactivación de ranking',
            self::RANKING_DELETED => 'Eliminación de ranking',
            self::RANKING_RULE_CREATED => 'Creación de regla de ranking',
            self::RANKING_RULE_UPDATED => 'Actualización de regla de ranking',
            self::RANKING_RULE_DEACTIVATED => 'Desactivación de regla de ranking',
            self::RANKING_RULE_DELETED => 'Eliminación de regla de ranking',
            self::RATING_SYSTEM_CREATED => 'Creación de sistema de rating',
            self::RATING_SYSTEM_UPDATED => 'Actualización de sistema de rating',
            self::RATING_SYSTEM_ACTIVATED => 'Activación de sistema de rating',
            self::RATING_SYSTEM_DEACTIVATED => 'Desactivación de sistema de rating',
            self::RATING_VERSION_CREATED => 'Creación de versión de reglas',
            self::RATING_VERSION_UPDATED => 'Actualización de versión de reglas',
            self::RATING_VERSION_PUBLISHED => 'Publicación de versión de reglas',
        };
    }

    public function categoryLabel(): string
    {
        return match ($this) {
            self::TOURNAMENT_CREATED,
            self::TOURNAMENT_UPDATED,
            self::TOURNAMENT_CLOSED,
            self::TOURNAMENT_PUBLISHED,
            self::TOURNAMENT_UNPUBLISHED,
            self::TOURNAMENT_PLAYING_TABLE_FAILURE_REPORTED,
            self::TOURNAMENT_TABLE_ALLOCATION_PAUSED,
            self::TOURNAMENT_TABLE_ALLOCATION_RESUMED => 'Torneos',
            self::COMPETITION_CREATED,
            self::COMPETITION_UPDATED => 'Competencias',
            self::PLAYER_CREATED,
            self::PLAYER_UPDATED,
            self::PLAYER_DEACTIVATED,
            self::PLAYER_DELETED => 'Jugadores',
            self::REGISTRATION_CREATED,
            self::REGISTRATION_DELETED,
            self::REGISTRATION_BULK_CREATED => 'Inscripciones',
            self::GROUPS_GENERATED,
            self::GROUP_CREATED,
            self::GROUP_PLAYER_ASSIGNED,
            self::GROUP_PLAYER_REMOVED,
            self::GROUP_PLAYER_MOVED,
            self::GROUPS_ROUND_ROBIN_GENERATED,
            self::GROUPS_REGENERATED,
            self::GROUP_PLAYER_STATUS_CHANGED,
            self::GROUP_MANUAL_TIEBREAK_APPLIED,
            self::GROUP_PLAYING_TABLE_RELEASED,
            self::GROUP_PLAYING_TABLE_ASSIGNED,
            self::GROUP_PLAYING_TABLE_MOVED,
            self::GROUP_CHECK_IN_EXCEPTION_GRANTED,
            self::GROUP_CHECK_IN_EXCEPTION_REVOKED => 'Grupos',
            self::TEAM_TIE_GAME_LINEUP_UPDATED,
            self::TEAM_TIE_FINISHED,
            self::TEAM_TIE_REOPENED,
            self::TEAM_TIE_RESULT_CHANGED => 'Enfrentamientos',
            self::BRACKET_CREATED,
            self::BRACKET_ROUND_ADVANCED => 'Llave',
            self::GAME_CREATED,
            self::GAME_DELETED,
            self::GAME_SET_RECORDED,
            self::GAME_RESULT_CORRECTED => 'Partidos',
            self::RANKING_CREATED,
            self::RANKING_UPDATED,
            self::RANKING_ACTIVATED,
            self::RANKING_DEACTIVATED,
            self::RANKING_DELETED,
            self::RANKING_RULE_CREATED,
            self::RANKING_RULE_UPDATED,
            self::RANKING_RULE_DEACTIVATED,
            self::RANKING_RULE_DELETED => 'Rankings',
            self::RATING_SYSTEM_CREATED,
            self::RATING_SYSTEM_UPDATED,
            self::RATING_SYSTEM_ACTIVATED,
            self::RATING_SYSTEM_DEACTIVATED,
            self::RATING_VERSION_CREATED,
            self::RATING_VERSION_UPDATED,
            self::RATING_VERSION_PUBLISHED => 'Sistemas de rating',
        };
    }

    public static function labelFor(?string $code): string
    {
        if ($code === null || $code === '') {
            return 'Acción desconocida';
        }

        return self::tryFrom($code)?->label() ?? $code;
    }

    public static function categoryLabelFor(?string $code, ?string $logName = null): string
    {
        $fromAction = self::tryFrom((string) $code)?->categoryLabel();

        if ($fromAction !== null) {
            return $fromAction;
        }

        return match ($logName) {
            'tournaments' => 'Torneos',
            'competitions' => 'Competencias',
            'players' => 'Jugadores',
            'registrations' => 'Inscripciones',
            'groups' => 'Grupos',
            'bracket' => 'Llave',
            'games' => 'Partidos',
            'team_ties' => 'Enfrentamientos',
            'rankings' => 'Rankings',
            'rating_systems' => 'Sistemas de rating',
            default => 'Auditoría',
        };
    }
}
