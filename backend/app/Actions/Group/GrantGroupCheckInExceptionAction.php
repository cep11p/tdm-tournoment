<?php

namespace App\Actions\Group;

use App\Models\Group;
use App\Models\Tournament;
use App\Support\Group\GroupPlayingTableGuard;
use App\Support\Group\GroupTableEligibility;
use App\Support\PlayingTable\TableAllocation;
use App\Support\PlayingTable\TableAllocationAuditor;
use App\Support\PlayingTable\TableAllocationScheduler;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Concede la habilitación excepcional de un grupo con participantes sin
 * acreditar (TABLES-3, reglas 4 a 8). No modifica ninguna acreditación: el
 * grupo pasa a ser elegible si tiene al menos un partido disputable, y la
 * reconciliación posterior al commit lo pone en la cola.
 *
 * Locks: Tournament → Group, el mismo orden que el reconciliador. Como la
 * carga de sets toma el grupo en modo compartido antes del partido, una carga
 * concurrente ve la habilitación confirmada o termina antes de que se conceda.
 */
final class GrantGroupCheckInExceptionAction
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

            // Repetición: ya está habilitado, sin cambios ni auditoría.
            if ($locked->hasCheckInException()) {
                return $locked;
            }

            if ($locked->playing_table_id !== null) {
                throw ValidationException::withMessages([
                    'group' => [GroupPlayingTableGuard::EXCEPTION_GROUP_HAS_TABLE_MESSAGE],
                ]);
            }

            $eligibility = GroupTableEligibility::evaluate($locked, checkInException: true);

            // Cubre también a los grupos finalizados (sin partidos abiertos).
            if (! $eligibility->hasOpenGames()) {
                throw ValidationException::withMessages([
                    'group' => [GroupPlayingTableGuard::EXCEPTION_NO_OPEN_GAMES_MESSAGE],
                ]);
            }

            $locked->check_in_exception_at = now();
            $locked->check_in_exception_by = Auth::id();
            $locked->save();

            $this->auditor->checkInExceptionGranted($locked, $eligibility, $reason);

            TableAllocationScheduler::afterCommit((int) $tournament->id);

            return $locked;
        });
    }
}
