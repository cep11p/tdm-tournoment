<?php

namespace App\Support\PlayingTable;

use App\Data\Audit\AuditEntry;
use App\Enums\AuditAction;
use App\Enums\GroupTableMoveReason;
use App\Enums\GroupTableReleaseReason;
use App\Enums\PlayingTableFailureOutcome;
use App\Enums\TableAllocationTrigger;
use App\Models\Group;
use App\Models\PlayingTable;
use App\Models\Tournament;
use App\Support\Audit\AuditContextBuilder;
use App\Support\Audit\AuditLogger;
use App\Support\Group\GroupTableEligibilityResult;

/**
 * Auditoría de la asignación automática de mesas (TABLES-3, docs/AUDIT.md).
 * Se invoca dentro de la transacción, después de aplicar el cambio.
 */
final class TableAllocationAuditor
{
    public function __construct(
        private readonly AuditLogger $auditLogger,
    ) {}

    /**
     * `skipped_groups`: grupos de mayor prioridad salteados en la misma pasada
     * por tener jugadores ocupados.
     *
     * @param  list<array{group_id: int, group_name: string, busy_player_ids: list<int>}>  $skippedGroups
     */
    public function assigned(
        Group $group,
        PlayingTable $table,
        int $queuePosition,
        TableAllocationTrigger $trigger,
        array $skippedGroups = [],
    ): void {
        $this->auditLogger->log(new AuditEntry(
            action: AuditAction::GROUP_PLAYING_TABLE_ASSIGNED,
            logName: 'groups',
            subject: $group,
            context: AuditContextBuilder::fromGroup($group),
            new: self::tableSnapshot($table),
            summary: [
                'group_id' => (int) $group->id,
                'group_name' => $group->name,
                'competition_id' => (int) $group->competition_id,
                'playing_table_id' => (int) $table->id,
                'playing_table_display_name' => $table->displayName(),
                'queued_at' => $group->table_queued_at?->toISOString(),
                'queue_position' => $queuePosition,
                'check_in_exception' => $group->hasCheckInException(),
                'trigger' => $trigger->value,
                'skipped_groups' => $skippedGroups,
            ],
        ));
    }

    public function released(
        Group $group,
        PlayingTable $table,
        ?string $assignedAt,
        GroupTableReleaseReason $reason,
        TableAllocationTrigger $trigger,
    ): void {
        $this->auditLogger->log(new AuditEntry(
            action: AuditAction::GROUP_PLAYING_TABLE_RELEASED,
            logName: 'groups',
            subject: $group,
            context: AuditContextBuilder::fromGroup($group),
            old: self::tableSnapshot($table),
            summary: [
                'group_id' => (int) $group->id,
                'group_name' => $group->name,
                'playing_table_id' => (int) $table->id,
                'playing_table_display_name' => $table->displayName(),
                'assigned_at' => $assignedAt,
                'reason' => $reason->value,
                'trigger' => $trigger->value,
            ],
        ));
    }

    /**
     * Traslado de un grupo que juega a otra mesa activa y libre, manual o por
     * falla de la mesa. El grupo conserva su prioridad y su `table_assigned_at`.
     */
    public function moved(
        Group $group,
        PlayingTable $from,
        PlayingTable $to,
        GroupTableMoveReason $reason,
    ): void {
        $this->auditLogger->log(new AuditEntry(
            action: AuditAction::GROUP_PLAYING_TABLE_MOVED,
            logName: 'groups',
            subject: $group,
            context: AuditContextBuilder::fromGroup($group),
            old: self::tableSnapshot($from),
            new: self::tableSnapshot($to),
            summary: [
                'group_id' => (int) $group->id,
                'group_name' => $group->name,
                'from_playing_table_id' => (int) $from->id,
                'from_playing_table_display_name' => $from->displayName(),
                'to_playing_table_id' => (int) $to->id,
                'to_playing_table_display_name' => $to->displayName(),
                'reason' => $reason->value,
            ],
        ));
    }

    /**
     * Falla de mesa: la mesa queda inactiva. `outcome` indica qué pasó con el
     * grupo que la usaba; el traslado o la liberación se auditan aparte.
     */
    public function failureReported(
        Tournament $tournament,
        PlayingTable $table,
        ?Group $affectedGroup,
        PlayingTableFailureOutcome $outcome,
        ?PlayingTable $target,
        ?string $reason,
    ): void {
        $this->auditLogger->log(new AuditEntry(
            action: AuditAction::TOURNAMENT_PLAYING_TABLE_FAILURE_REPORTED,
            logName: 'tournaments',
            subject: $tournament,
            context: AuditContextBuilder::fromTournament($tournament),
            old: ['active' => true],
            new: ['active' => false],
            summary: [
                'playing_table_id' => (int) $table->id,
                'playing_table_display_name' => $table->displayName(),
                'affected_group_id' => $affectedGroup !== null ? (int) $affectedGroup->id : null,
                'affected_group_name' => $affectedGroup?->name,
                'outcome' => $outcome->value,
                'target_playing_table_id' => $target !== null ? (int) $target->id : null,
            ],
            reason: $reason,
        ));
    }

    public function paused(Tournament $tournament): void
    {
        $this->auditLogger->log(new AuditEntry(
            action: AuditAction::TOURNAMENT_TABLE_ALLOCATION_PAUSED,
            logName: 'tournaments',
            subject: $tournament,
            context: AuditContextBuilder::fromTournament($tournament),
            new: ['paused_at' => $tournament->table_assignment_paused_at?->toISOString()],
            summary: ['tournament_id' => (int) $tournament->id],
        ));
    }

    public function resumed(Tournament $tournament, ?string $pausedAt, int $assignmentsCount): void
    {
        $this->auditLogger->log(new AuditEntry(
            action: AuditAction::TOURNAMENT_TABLE_ALLOCATION_RESUMED,
            logName: 'tournaments',
            subject: $tournament,
            context: AuditContextBuilder::fromTournament($tournament),
            old: ['paused_at' => $pausedAt],
            summary: [
                'tournament_id' => (int) $tournament->id,
                'assignments_count' => $assignmentsCount,
            ],
        ));
    }

    /**
     * Habilitación excepcional concedida por el organizador. `missing_check_ins`
     * y `disputable_games_count` reflejan el grupo al momento de concederla.
     */
    public function checkInExceptionGranted(
        Group $group,
        GroupTableEligibilityResult $eligibility,
        ?string $reason,
    ): void {
        $this->auditLogger->log(new AuditEntry(
            action: AuditAction::GROUP_CHECK_IN_EXCEPTION_GRANTED,
            logName: 'groups',
            subject: $group,
            context: AuditContextBuilder::fromGroup($group),
            new: [
                'check_in_exception_at' => $group->check_in_exception_at?->toISOString(),
            ],
            summary: [
                'group_id' => (int) $group->id,
                'group_name' => $group->name,
                'missing_check_ins' => $eligibility->missingCheckIns,
                'disputable_games_count' => count($eligibility->disputableGameIds),
            ],
            reason: $reason,
        ));
    }

    /**
     * Revocación manual (`trigger: manual`, con el motivo del cuerpo) o
     * limpieza automática al finalizar el grupo (`trigger: group_finished`).
     */
    public function checkInExceptionRevoked(
        Group $group,
        ?string $grantedAt,
        ?int $grantedBy,
        TableAllocationTrigger $trigger,
        bool $wasQueued,
        bool $remainsQueued,
        ?string $reason = null,
    ): void {
        $this->auditLogger->log(new AuditEntry(
            action: AuditAction::GROUP_CHECK_IN_EXCEPTION_REVOKED,
            logName: 'groups',
            subject: $group,
            context: AuditContextBuilder::fromGroup($group),
            old: [
                'check_in_exception_at' => $grantedAt,
                'check_in_exception_by' => $grantedBy,
            ],
            summary: [
                'group_id' => (int) $group->id,
                'group_name' => $group->name,
                'trigger' => $trigger->value,
                'was_queued' => $wasQueued,
                'remains_queued' => $remainsQueued,
            ],
            reason: $trigger === TableAllocationTrigger::Manual ? $reason : null,
        ));
    }

    /**
     * @return array{playing_table_id: int, playing_table_display_name: string}
     */
    private static function tableSnapshot(PlayingTable $table): array
    {
        return [
            'playing_table_id' => (int) $table->id,
            'playing_table_display_name' => $table->displayName(),
        ];
    }
}
