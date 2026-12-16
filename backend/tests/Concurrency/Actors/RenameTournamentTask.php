<?php

namespace Tests\Concurrency\Actors;

use App\Actions\Tournament\UpdateTournamentAction;
use App\Models\Tournament;

final class RenameTournamentTask implements ActorTask
{
    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        $tournament = $context->app->make(UpdateTournamentAction::class)(
            Tournament::query()->findOrFail((int) $arguments['tournament_id']),
            ['name' => (string) $arguments['name']],
        );

        return [
            'name' => $tournament->name,
            'public_id' => $tournament->public_id,
            'published_at' => $tournament->published_at?->toIso8601String(),
        ];
    }
}
