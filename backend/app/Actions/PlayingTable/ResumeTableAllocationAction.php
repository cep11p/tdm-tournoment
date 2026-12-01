<?php

namespace App\Actions\PlayingTable;

use App\Enums\TableAllocationTrigger;
use App\Models\Tournament;
use App\Support\PlayingTable\TableAllocation;
use App\Support\PlayingTable\TableAllocationAuditor;
use App\Support\PlayingTable\TableAllocationScheduler;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Throwable;

/**
 * Reanuda la asignación automática de mesas del torneo (TABLES-3, regla 22):
 * quita la pausa y reconcilia (trigger `resume`), asignando las mesas libres
 * en orden FIFO y con adelantamiento.
 *
 * Quitar la pausa, reconciliar y auditar la reanudación (con
 * `assignments_count`) ocurren en una sola transacción. Es seguro porque la
 * transacción solo toma el lock del torneo y escribe antes de reconciliar: no
 * hace lecturas consistentes previas, así que la vista del reconciliador se
 * abre después del lock (ver ReconcileTournamentTableAllocationAction::reconcileLocked).
 * Si la reconciliación falla, se registra con el torneo y el trigger, la
 * transacción se revierte y el torneo sigue en pausa.
 *
 * Idempotente: si no está en pausa, no cambia nada, no reconcilia ni audita.
 */
final class ResumeTableAllocationAction
{
    private const ATTEMPTS = 3;

    public function __construct(
        private readonly ReconcileTournamentTableAllocationAction $reconcile,
        private readonly TableAllocationAuditor $auditor,
    ) {}

    public function __invoke(Tournament $tournament): void
    {
        TableAllocation::ensureEnabled();
        TournamentLifecycleGuard::ensureMutable($tournament);

        try {
            DB::transaction(function () use ($tournament): void {
                $locked = Tournament::query()
                    ->whereKey($tournament->id)
                    ->lockForUpdate()
                    ->firstOrFail();

                TournamentLifecycleGuard::ensureMutable($locked);

                if (! $locked->isTableAssignmentPaused()) {
                    return;
                }

                $pausedAt = $locked->table_assignment_paused_at->toISOString();

                $locked->table_assignment_paused_at = null;
                $locked->save();

                $outcome = $this->reconcile->reconcileLocked($locked, TableAllocationTrigger::Resume);

                $this->auditor->resumed($locked, $pausedAt, count($outcome['assigned']));
            }, self::ATTEMPTS);
        } catch (Throwable $exception) {
            if (! $exception instanceof ValidationException) {
                TableAllocationScheduler::reportFailure($exception, (int) $tournament->id, TableAllocationTrigger::Resume);
            }

            throw $exception;
        }
    }
}
