<?php

namespace Tests\Concurrency\Actors;

use App\Actions\PlayingTable\RecalculateTableAllocationAction;
use App\Models\Tournament;

/**
 * Recálculo manual de la asignación con la Action real (el mismo
 * reconciliador, trigger `manual_recalculation`, con reintentos).
 *
 * Argumentos: tournament_id.
 */
final class RecalculateAllocationTask implements ActorTask
{
    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        return $context->app->make(RecalculateTableAllocationAction::class)(
            Tournament::query()->findOrFail((int) $arguments['tournament_id']),
        );
    }
}
