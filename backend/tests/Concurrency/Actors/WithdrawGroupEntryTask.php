<?php

namespace Tests\Concurrency\Actors;

use App\Actions\Group\SetGroupEntryStatusAction;
use App\Enums\GroupPlayerStatus;
use App\Enums\GroupPlayerStatusReason;
use App\Models\Group;

/**
 * Retira una inscripción del grupo con la Action real: sus partidos abiertos
 * se cierran por W.O. a favor del rival.
 *
 * Argumentos: group_id, competition_entry_id.
 */
final class WithdrawGroupEntryTask implements ActorTask
{
    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        $groupEntry = $context->app->make(SetGroupEntryStatusAction::class)(
            Group::query()->findOrFail((int) $arguments['group_id']),
            [
                'competition_entry_id' => (int) $arguments['competition_entry_id'],
                'status' => GroupPlayerStatus::Withdrawn,
                'reason' => GroupPlayerStatusReason::NoShow,
            ],
        );

        return [
            'group_entry_id' => (int) $groupEntry->id,
            'status' => $groupEntry->status->value,
        ];
    }
}
