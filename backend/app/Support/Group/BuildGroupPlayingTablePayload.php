<?php

namespace App\Support\Group;

use App\Models\Group;
use App\Models\PlayingTable;
use App\Models\Tournament;
use App\Support\PlayingTable\TableAllocationSnapshot;

/**
 * Lectura operativa protegida de la mesa de un grupo (TABLES-3, contrato
 * `table-status`). Los Resources públicos no exponen la mesa del grupo.
 */
final class BuildGroupPlayingTablePayload
{
    /**
     * Estado del grupo en la asignación automática de mesas (contrato
     * `table-status` de TABLES-3). Lee el estado ya confirmado: se invoca
     * después del commit y de la reconciliación que este dispara.
     *
     * @return array<string, mixed>
     */
    public static function status(Group $group): array
    {
        $group->loadMissing('competition');
        $tournament = Tournament::query()->findOrFail($group->competition->tournament_id);
        $snapshot = TableAllocationSnapshot::forTournament($tournament);
        $groupId = (int) $group->id;
        $current = $snapshot->group($groupId) ?? $group->fresh(['playingTable']);
        $evaluation = $snapshot->evaluation($groupId) ?? GroupTableEligibility::evaluate($current);
        $table = $current->playingTable;

        $current->loadMissing('checkInExceptionBy:id,name');
        $grantedBy = $current->checkInExceptionBy;

        return [
            'group_id' => $groupId,
            'state' => $snapshot->state($groupId),
            'playing_table' => $table instanceof PlayingTable ? self::table($table) : null,
            'assigned_at' => $current->table_assigned_at?->toISOString(),
            'queued_at' => $current->table_queued_at?->toISOString(),
            'queue_position' => $snapshot->queuePosition($groupId),
            'tournament_paused' => $tournament->isTableAssignmentPaused(),
            'check_in_exception' => $current->hasCheckInException()
                ? [
                    'granted_at' => $current->check_in_exception_at->toISOString(),
                    'granted_by' => $grantedBy !== null
                        ? ['id' => (int) $grantedBy->id, 'name' => $grantedBy->name]
                        : null,
                ]
                : null,
            'missing_check_ins' => $evaluation->missingCheckIns,
            'disputable_game_ids' => $evaluation->disputableGameIds,
            'busy_players' => $snapshot->busyPlayers($groupId),
            'reasons' => $evaluation->reasonsPayload(),
            'warnings' => $snapshot->warningsFor($groupId),
        ];
    }

    /**
     * @return array{id: int, number: int, display_name: string}
     */
    private static function table(PlayingTable $table): array
    {
        return [
            'id' => (int) $table->id,
            'number' => (int) $table->number,
            'display_name' => $table->displayName(),
        ];
    }
}
