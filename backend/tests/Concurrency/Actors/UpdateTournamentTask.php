<?php

namespace Tests\Concurrency\Actors;

use App\Actions\Tournament\UpdateTournamentAction;
use App\Models\Tournament;

/**
 * Edita un torneo con la Action real.
 *
 * Argumentos: tournament_id, payload.
 */
final class UpdateTournamentTask implements ActorTask
{
    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        $tournament = $context->app->make(UpdateTournamentAction::class)(
            Tournament::query()->findOrFail((int) $arguments['tournament_id']),
            (array) $arguments['payload'],
        );

        return [
            'start_date' => $tournament->start_date?->toDateString(),
        ];
    }
}
