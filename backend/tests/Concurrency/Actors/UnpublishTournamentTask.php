<?php

namespace Tests\Concurrency\Actors;

use App\Actions\Tournament\UnpublishTournamentAction;
use App\Models\Tournament;

final class UnpublishTournamentTask implements ActorTask
{
    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        $tournament = $context->app->make(UnpublishTournamentAction::class)(
            Tournament::query()->findOrFail((int) $arguments['tournament_id']),
        );

        return [
            'public_id' => $tournament->public_id,
            'published_at' => $tournament->published_at?->toIso8601String(),
        ];
    }
}
