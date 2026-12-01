<?php

namespace Tests\Concurrency\Actors;

use App\Actions\PlayingTable\ReconcileTournamentTableAllocationAction;
use App\Enums\TableAllocationTrigger;

/**
 * Ejecuta la Action real del reconciliador de mesas (TABLES-3) sobre un
 * torneo, con su propia transacción y reintentos.
 *
 * Argumentos: tournament_id: int, trigger?: valor de TableAllocationTrigger
 * (por defecto `automatic`).
 */
final class ReconcileTournamentTask implements ActorTask
{
    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        $trigger = TableAllocationTrigger::from((string) ($arguments['trigger'] ?? TableAllocationTrigger::Automatic->value));

        return $context->app->make(ReconcileTournamentTableAllocationAction::class)(
            (int) $arguments['tournament_id'],
            $trigger,
        );
    }
}
