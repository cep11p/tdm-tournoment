<?php

namespace Tests\Concurrency\Actors;

use App\Actions\Group\GenerateGroupRoundRobinScheduleAction;
use App\Models\Group;

/**
 * Genera el round robin del grupo con la Action real: partidos en singles y
 * dobles, enfrentamientos con sus partidos internos en equipos.
 *
 * Argumentos: group_id.
 */
final class GenerateGroupScheduleTask implements ActorTask
{
    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        $created = $context->app->make(GenerateGroupRoundRobinScheduleAction::class)(
            Group::query()->findOrFail((int) $arguments['group_id']),
        );

        return ['created' => $created->count()];
    }
}
