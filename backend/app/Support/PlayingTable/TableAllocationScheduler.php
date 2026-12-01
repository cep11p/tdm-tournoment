<?php

namespace App\Support\PlayingTable;

use App\Actions\PlayingTable\ReconcileTournamentTableAllocationAction;
use App\Enums\TableAllocationTrigger;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Dispara la reconciliación de mesas de un torneo después del commit de la
 * operación que la origina (TABLES-3). Se ejecuta de forma sincrónica y un
 * fallo no revierte la operación principal: se registra en el log con el
 * torneo y la siguiente reconciliación, que recalcula todo el torneo, corrige
 * el estado.
 */
final class TableAllocationScheduler
{
    public const FAILURE_LOG_MESSAGE = 'No se pudo reconciliar la asignación de mesas del torneo.';

    /**
     * Fuera de una transacción, reconcilia de inmediato.
     */
    public static function afterCommit(
        int $tournamentId,
        TableAllocationTrigger $trigger = TableAllocationTrigger::Automatic,
    ): void {
        if (! TableAllocation::enabled()) {
            return;
        }

        DB::afterCommit(static fn () => self::run($tournamentId, $trigger));
    }

    /**
     * @return array{assigned: list<int>, released: list<int>}|null null si falló.
     */
    public static function run(
        int $tournamentId,
        TableAllocationTrigger $trigger = TableAllocationTrigger::Automatic,
    ): ?array {
        if (! TableAllocation::enabled()) {
            return ['assigned' => [], 'released' => []];
        }

        try {
            return app(ReconcileTournamentTableAllocationAction::class)($tournamentId, $trigger);
        } catch (Throwable $exception) {
            self::reportFailure($exception, $tournamentId, $trigger);

            return null;
        }
    }

    /**
     * Reconciliación pedida explícitamente (recálculo manual): registra el
     * fallo igual que run() y lo propaga.
     *
     * @return array{assigned: list<int>, released: list<int>}
     *
     * @throws Throwable
     */
    public static function runOrFail(int $tournamentId, TableAllocationTrigger $trigger): array
    {
        if (! TableAllocation::enabled()) {
            return ['assigned' => [], 'released' => []];
        }

        try {
            return app(ReconcileTournamentTableAllocationAction::class)($tournamentId, $trigger);
        } catch (Throwable $exception) {
            self::reportFailure($exception, $tournamentId, $trigger);

            throw $exception;
        }
    }

    public static function reportFailure(Throwable $exception, int $tournamentId, TableAllocationTrigger $trigger): void
    {
        Log::error(self::FAILURE_LOG_MESSAGE, [
            'tournament_id' => $tournamentId,
            'trigger' => $trigger->value,
            'exception' => $exception,
        ]);
    }
}
