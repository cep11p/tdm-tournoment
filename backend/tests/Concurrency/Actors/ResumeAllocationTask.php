<?php

namespace Tests\Concurrency\Actors;

use App\Actions\PlayingTable\ResumeTableAllocationAction;
use App\Models\Tournament;

/**
 * Reanuda la asignación con la Action real: quita la pausa y reconcilia
 * (reconcileLocked) en la misma transacción.
 *
 * Argumentos: tournament_id.
 */
final class ResumeAllocationTask implements ActorTask
{
    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        $context->app->make(ResumeTableAllocationAction::class)(
            Tournament::query()->findOrFail((int) $arguments['tournament_id']),
        );

        return null;
    }
}
