<?php

namespace App\Actions\Group;

use App\Enums\GroupTableMoveReason;
use App\Enums\TableAllocationTrigger;
use App\Models\Group;
use App\Models\PlayingTable;
use App\Models\Tournament;
use App\Support\Group\GroupPlayingTableGuard;
use App\Support\PlayingTable\TableAllocation;
use App\Support\PlayingTable\TableAllocationAuditor;
use App\Support\PlayingTable\TableAllocationScheduler;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Traslada un grupo que está jugando a otra mesa activa y libre del torneo
 * (TABLES-3). La asignación es automática: un grupo sin mesa no se puede
 * trasladar. Nunca desplaza a otro grupo. El grupo conserva su prioridad
 * (`table_queued_at`) y su `table_assigned_at`. Se permite con la asignación
 * en pausa.
 *
 * Locks: Tournament → Group → PlayingTable (actual y destino, por id
 * ascendente), el orden del reconciliador. La mesa que queda libre se
 * asigna en la reconciliación posterior al commit.
 */
final class MoveGroupPlayingTableAction
{
    public function __construct(
        private readonly TableAllocationAuditor $auditor,
    ) {}

    public function __invoke(Group $group, int $playingTableId): Group
    {
        TableAllocation::ensureEnabled();
        $group->loadMissing('competition.tournament');
        TournamentLifecycleGuard::ensureMutableForGroup($group);
        GroupPlayingTableGuard::ensureTableAllocationGroup($group);

        return DB::transaction(function () use ($group, $playingTableId): Group {
            $tournament = Tournament::query()
                ->whereKey($group->competition->tournament_id)
                ->lockForUpdate()
                ->firstOrFail();

            TournamentLifecycleGuard::ensureMutable($tournament);

            $locked = Group::query()
                ->whereKey($group->id)
                ->lockForUpdate()
                ->firstOrFail();
            $locked->setRelation('competition', $group->competition);
            $locked->competition->setRelation('tournament', $tournament);

            if ($locked->playing_table_id === null) {
                throw ValidationException::withMessages([
                    'group' => [GroupPlayingTableGuard::NO_ASSIGNED_TABLE_MESSAGE],
                ]);
            }

            $currentTableId = (int) $locked->playing_table_id;

            // Repetición: misma mesa, sin cambios ni auditoría.
            if ($currentTableId === $playingTableId) {
                return $locked;
            }

            $tables = PlayingTable::query()
                ->whereKey([$currentTableId, $playingTableId])
                ->orderBy('id')
                ->lockForUpdate()
                ->get()
                ->keyBy('id');

            $target = GroupPlayingTableGuard::ensureMoveTarget(
                $tables->get($playingTableId),
                (int) $tournament->id,
                (int) $locked->id,
                'playing_table_id',
            );
            $current = $tables->get($currentTableId);

            try {
                $locked->playing_table_id = $target->id;
                $locked->save();
            } catch (UniqueConstraintViolationException) {
                throw ValidationException::withMessages([
                    'playing_table_id' => [GroupPlayingTableGuard::TABLE_ASSIGNED_TO_OTHER_GROUP_MESSAGE],
                ]);
            }

            $locked->setRelation('playingTable', $target);

            $this->auditor->moved($locked, $current, $target, GroupTableMoveReason::Manual);

            TableAllocationScheduler::afterCommit((int) $tournament->id, TableAllocationTrigger::Manual);

            return $locked;
        });
    }
}
