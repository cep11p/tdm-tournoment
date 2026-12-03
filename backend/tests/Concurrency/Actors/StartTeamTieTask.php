<?php

namespace Tests\Concurrency\Actors;

use App\Actions\Game\RecordGameSetAction;
use App\Actions\TeamTie\SetTeamTieGameLineupAction;
use App\Models\Game;
use App\Models\TeamTieGame;

/**
 * Arma el lineup de un partido interno y carga el set que inicia el
 * enfrentamiento. Las dos Actions son las reales.
 *
 * Argumentos: team_tie_game_id, entry1_player_ids, entry2_player_ids,
 * table_allocation_enabled (opcional).
 */
final class StartTeamTieTask implements ActorTask
{
    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        $context->useTableAllocation($arguments);

        $rubber = TeamTieGame::query()->findOrFail((int) $arguments['team_tie_game_id']);

        $context->app->make(SetTeamTieGameLineupAction::class)($rubber, [
            'entry1_player_ids' => array_map('intval', (array) $arguments['entry1_player_ids']),
            'entry2_player_ids' => array_map('intval', (array) $arguments['entry2_player_ids']),
        ]);

        $game = $context->app->make(RecordGameSetAction::class)(
            Game::query()->findOrFail((int) $rubber->game_id),
            [
                'set_number' => 1,
                'player1_score' => 11,
                'player2_score' => 0,
            ],
        );

        $teamTie = $rubber->teamTie()->firstOrFail();

        return [
            'team_tie_id' => (int) $teamTie->id,
            'team_tie_status' => $teamTie->status->value,
            'game_id' => (int) $game->id,
            'game_status' => $game->status->value,
            'table_allocation_enabled' => (bool) config('tdm.table_allocation_enabled'),
        ];
    }
}
