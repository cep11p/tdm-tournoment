<?php

namespace Tests\Concurrency\Actors;

use App\Actions\Tournament\CloseTournamentAction;
use App\Models\Tournament;

final class CloseTournamentTask implements ActorTask
{
    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        $tournament = $context->app->make(CloseTournamentAction::class)(
            Tournament::query()->findOrFail((int) $arguments['tournament_id']),
        );

        return [
            'status' => $tournament->status->value,
            'published_at' => $tournament->published_at?->toIso8601String(),
        ];
    }
}
