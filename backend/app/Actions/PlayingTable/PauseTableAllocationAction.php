<?php

namespace App\Actions\PlayingTable;

use App\Models\Tournament;
use App\Support\PlayingTable\TableAllocation;
use App\Support\PlayingTable\TableAllocationAuditor;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Support\Facades\DB;

/**
 * Pausa la asignación automática de mesas del torneo (TABLES-3, regla 22).
 * Los grupos con mesa siguen jugando y la liberan al finalizar; la cola, la
 * elegibilidad y la disponibilidad de los jugadores se siguen actualizando,
 * pero el reconciliador no asigna mesas nuevas.
 *
 * Idempotente: si ya está en pausa, no cambia nada ni audita.
 * Locks: Tournament, el mismo que toma el reconciliador antes de leer la pausa.
 */
final class PauseTableAllocationAction
{
    public function __construct(
        private readonly TableAllocationAuditor $auditor,
    ) {}

    public function __invoke(Tournament $tournament): void
    {
        TableAllocation::ensureEnabled();
        TournamentLifecycleGuard::ensureMutable($tournament);

        DB::transaction(function () use ($tournament): void {
            $locked = Tournament::query()
                ->whereKey($tournament->id)
                ->lockForUpdate()
                ->firstOrFail();

            TournamentLifecycleGuard::ensureMutable($locked);

            if ($locked->isTableAssignmentPaused()) {
                return;
            }

            $locked->table_assignment_paused_at = now();
            $locked->save();

            $this->auditor->paused($locked);
        });
    }
}
