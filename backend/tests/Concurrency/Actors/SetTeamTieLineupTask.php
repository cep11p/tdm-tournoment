<?php

namespace Tests\Concurrency\Actors;

use App\Actions\TeamTie\SetTeamTieGameLineupAction;
use App\Models\TeamTieGame;
use App\Models\TeamTieGameMember;

/**
 * Confirma el lineup de un partido interno, sin cargar un set.
 *
 * Argumentos: team_tie_game_id, entry1_player_ids, entry2_player_ids,
 * table_allocation_enabled (opcional).
 */
final class SetTeamTieLineupTask implements ActorTask
{
    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        $context->useTableAllocation($arguments);

        $rubber = TeamTieGame::query()->findOrFail((int) $arguments['team_tie_game_id']);

        $context->app->make(SetTeamTieGameLineupAction::class)($rubber, [
            'entry1_player_ids' => array_map('intval', (array) $arguments['entry1_player_ids']),
            'entry2_player_ids' => array_map('intval', (array) $arguments['entry2_player_ids']),
        ]);

        return [
            'team_tie_game_id' => (int) $rubber->id,
            'members' => TeamTieGameMember::query()->where('team_tie_game_id', $rubber->id)->count(),
            'table_allocation_enabled' => (bool) config('tdm.table_allocation_enabled'),
        ];
    }
}
