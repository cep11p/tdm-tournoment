<?php

namespace App\Actions\Group;

use App\Enums\TableAllocationTrigger;
use App\Models\Group;
use App\Models\Tournament;
use App\Support\Group\GroupPlayingTableGuard;
use App\Support\Group\GroupTableEligibility;
use App\Support\PlayingTable\TableAllocation;
use App\Support\PlayingTable\TableAllocationAuditor;
use App\Support\PlayingTable\TableAllocationScheduler;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Revoca la habilitación excepcional de un grupo sin mesa (TABLES-3, regla 8).
 * Con mesa se rechaza: el grupo la conserva y sigue jugando.
 *
 * Si el grupo esperaba en la cola, sale de ella salvo que ya cumpla la regla
 * normal de acreditación, en cuyo caso conserva su prioridad (regla 15).
 *
 * Locks: Tournament → Group, el mismo orden que el reconciliador; la mesa se
 * comprueba con ambos tomados, así que una asignación concurrente termina
 * antes (y la revocación se rechaza) o empieza después.
 */
final class RevokeGroupCheckInExceptionAction
{
    public function __construct(
        private readonly TableAllocationAuditor $auditor,
    ) {}

    public function __invoke(Group $group, ?string $reason = null): Group
    {
        TableAllocation::ensureEnabled();
        $group->loadMissing('competition.tournament');
        TournamentLifecycleGuard::ensureMutableForGroup($group);
        GroupPlayingTableGuard::ensureTableAllocationGroup($group);

        return DB::transaction(function () use ($group, $reason): Group {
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

            if (! $locked->hasCheckInException()) {
                throw ValidationException::withMessages([
                    'group' => [GroupPlayingTableGuard::NO_CHECK_IN_EXCEPTION_MESSAGE],
                ]);
            }

            if ($locked->playing_table_id !== null) {
                throw ValidationException::withMessages([
                    'group' => [GroupPlayingTableGuard::REVOKE_EXCEPTION_WITH_TABLE_MESSAGE],
                ]);
            }

            $grantedAt = $locked->check_in_exception_at->toISOString();
            $grantedBy = $locked->check_in_exception_by !== null ? (int) $locked->check_in_exception_by : null;
            $wasQueued = $locked->table_queued_at !== null;

            $eligibility = GroupTableEligibility::evaluate($locked, checkInException: false);

            $locked->check_in_exception_at = null;
            $locked->check_in_exception_by = null;

            if (! $eligibility->eligible) {
                $locked->table_queued_at = null;
            }

            $locked->save();

            $this->auditor->checkInExceptionRevoked(
                $locked,
                $grantedAt,
                $grantedBy,
                TableAllocationTrigger::Manual,
                wasQueued: $wasQueued,
                remainsQueued: $locked->table_queued_at !== null,
                reason: $reason,
            );

            TableAllocationScheduler::afterCommit((int) $tournament->id);

            return $locked;
        });
    }
}
