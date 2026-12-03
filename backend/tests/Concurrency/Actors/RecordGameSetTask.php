<?php

namespace Tests\Concurrency\Actors;

use App\Actions\Game\RecordGameSetAction;
use App\Models\Game;

/**
 * Carga un set con la Action real. Si el set finaliza un partido de grupo,
 * la Action reconcilia las mesas después de su commit, en este mismo proceso.
 *
 * Argumentos: game_id, set_number, player1_score, player2_score.
 */
final class RecordGameSetTask implements ActorTask
{
    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        $context->useTableAllocation($arguments);

        $game = $context->app->make(RecordGameSetAction::class)(
            Game::query()->findOrFail((int) $arguments['game_id']),
            [
                'set_number' => (int) $arguments['set_number'],
                'player1_score' => (int) $arguments['player1_score'],
                'player2_score' => (int) $arguments['player2_score'],
            ],
        );

        return [
            'game_id' => (int) $game->id,
            'status' => $game->status->value,
            'winner_entry_id' => $game->winner_entry_id,
            'table_allocation_enabled' => (bool) config('tdm.table_allocation_enabled'),
        ];
    }
}
