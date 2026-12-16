<?php

namespace Tests\Concurrency\Actors;

use App\Actions\Tournament\PublishTournamentAction;
use App\Models\Tournament;

final class PublishTournamentTask implements ActorTask
{
    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        $tournament = $context->app->make(PublishTournamentAction::class)(
            Tournament::query()->findOrFail((int) $arguments['tournament_id']),
        );

        return [
            'public_id' => $tournament->public_id,
            'published_at' => $tournament->published_at?->toIso8601String(),
            'status' => $tournament->status->value,
        ];
    }
}
