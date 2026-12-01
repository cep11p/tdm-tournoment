<?php

namespace Tests\Concurrency\Actors;

use App\Actions\PlayingTable\PauseTableAllocationAction;
use App\Models\Tournament;

/**
 * Pausa la asignación automática de mesas con la Action real.
 *
 * Argumentos: tournament_id.
 */
final class PauseAllocationTask implements ActorTask
{
    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        $context->app->make(PauseTableAllocationAction::class)(
            Tournament::query()->findOrFail((int) $arguments['tournament_id']),
        );

        return null;
    }
}
