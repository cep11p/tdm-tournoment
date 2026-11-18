<?php

namespace App\Support\PlayingTable;

use App\Models\Group;
use App\Models\PlayingTable;
use App\Models\Tournament;

/**
 * Vista general de la asignación de mesas de un torneo (contrato
 * `table-allocation` de TABLES-3): mesas con su grupo, cola FIFO con los
 * grupos bloqueados, grupos no listos y advertencias. Lee el estado ya
 * confirmado: las mutaciones lo invocan después del commit y de la
 * reconciliación que este dispara.
 */
final class BuildTableAllocationPayload
{
    /**
     * @return array<string, mixed>
     */
    public static function forTournament(Tournament $tournament): array
    {
        $tournament = $tournament->fresh();
        $snapshot = TableAllocationSnapshot::forTournament($tournament);

        $groupsByTable = $snapshot->groups()
            ->filter(static fn (Group $group): bool => $group->playing_table_id !== null)
            ->keyBy(static fn (Group $group): int => (int) $group->playing_table_id);

        $tables = PlayingTable::query()
            ->where('tournament_id', $tournament->id)
            ->orderBy('sort_order')
            ->orderBy('number')
            ->orderBy('id')
            ->get()
            ->map(static fn (PlayingTable $table): array => [
                'id' => (int) $table->id,
                'number' => (int) $table->number,
                'display_name' => $table->displayName(),
                'active' => (bool) $table->active,
                'group' => self::playingGroup($snapshot, $groupsByTable->get((int) $table->id)),
            ])
            ->values()
            ->all();

        $queue = array_map(static function (array $item) use ($snapshot): array {
            $group = $snapshot->group($item['group_id']);

            return [
                'position' => $item['position'],
                ...self::groupIdentity($group),
                'queued_at' => $group->table_queued_at?->toISOString(),
                'state' => $item['state'],
                'check_in_exception' => $group->hasCheckInException(),
                'busy_players' => $item['busy_players'],
            ];
        }, $snapshot->queue());

        $notReady = $snapshot->groups()
            ->filter(static fn (Group $group): bool => $snapshot->state((int) $group->id) === TableAllocationSnapshot::STATE_NOT_READY
                && $snapshot->evaluation((int) $group->id)->hasOpenGames())
            ->map(static function (Group $group) use ($snapshot): array {
                $evaluation = $snapshot->evaluation((int) $group->id);

                return [
                    ...self::groupIdentity($group),
                    'check_in_exception' => $group->hasCheckInException(),
                    'reasons' => $evaluation->reasonsPayload(),
                    'missing_check_ins' => $evaluation->missingCheckIns,
                ];
            })
            ->values()
            ->all();

        return [
            'tournament_id' => (int) $tournament->id,
            'paused' => $tournament->isTableAssignmentPaused(),
            'paused_at' => $tournament->table_assignment_paused_at?->toISOString(),
            'tables' => $tables,
            'queue' => $queue,
            'not_ready' => $notReady,
            'warnings' => $snapshot->warnings(),
        ];
    }

    /**
     * @return array<string, mixed>|null
     */
    private static function playingGroup(TableAllocationSnapshot $snapshot, ?Group $group): ?array
    {
        if ($group === null) {
            return null;
        }

        $evaluation = $snapshot->evaluation((int) $group->id);

        return [
            'id' => (int) $group->id,
            'name' => $group->name,
            'competition_id' => (int) $group->competition_id,
            'competition_name' => (string) $group->competition->name,
            'assigned_at' => $group->table_assigned_at?->toISOString(),
            'check_in_exception' => $group->hasCheckInException(),
            'open_games_count' => count($evaluation->openGameIds),
            'disputable_games_count' => count($evaluation->disputableGameIds),
        ];
    }

    /**
     * @return array{group_id: int, group_name: string, competition_id: int, competition_name: string}
     */
    private static function groupIdentity(Group $group): array
    {
        return [
            'group_id' => (int) $group->id,
            'group_name' => $group->name,
            'competition_id' => (int) $group->competition_id,
            'competition_name' => (string) $group->competition->name,
        ];
    }
}
