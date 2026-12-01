<?php

namespace App\Actions\PlayingTable;

use App\Enums\TableAllocationTrigger;
use App\Models\Tournament;
use App\Support\PlayingTable\TableAllocation;
use App\Support\PlayingTable\TableAllocationScheduler;
use App\Support\Tournament\TournamentLifecycleGuard;

/**
 * Recálculo manual de la asignación de mesas (TABLES-3): ejecuta el mismo
 * reconciliador que la asignación automática, con trigger
 * `manual_recalculation`. Es la recuperación operativa ante un fallo de una
 * reconciliación disparada después de un commit.
 *
 * Idempotente: solo se auditan las asignaciones o liberaciones que produzca.
 * Un fallo se registra con el torneo y el trigger, y se propaga.
 */
final class RecalculateTableAllocationAction
{
    /**
     * @return array{assigned: list<int>, released: list<int>}
     */
    public function __invoke(Tournament $tournament): array
    {
        TableAllocation::ensureEnabled();
        TournamentLifecycleGuard::ensureMutable($tournament);

        return TableAllocationScheduler::runOrFail(
            (int) $tournament->id,
            TableAllocationTrigger::ManualRecalculation,
        );
    }
}
