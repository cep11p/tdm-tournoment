<?php

namespace Tests\Concurrency\Actors;

use App\Actions\Group\RegenerateRandomGroupsForCompetitionAction;
use App\Models\Competition;

/**
 * Regenera los grupos con la Action real.
 *
 * Argumentos: competition_id, groups_count, table_allocation_enabled (opcional).
 */
final class RegenerateRandomGroupsTask implements ActorTask
{
    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        $context->useTableAllocation($arguments);

        $competition = Competition::query()->findOrFail((int) $arguments['competition_id']);
        $result = $context->app->make(RegenerateRandomGroupsForCompetitionAction::class)(
            $competition,
            (int) $arguments['groups_count'],
        );

        return [
            'groups_removed' => $result['groups_removed'],
            'games_removed' => $result['games_removed'],
            'team_ties_removed' => $result['team_ties_removed'],
            'groups_created' => $result['groups_created'],
            'table_allocation_enabled' => (bool) config('tdm.table_allocation_enabled'),
        ];
    }
}
