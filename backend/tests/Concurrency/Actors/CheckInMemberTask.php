<?php

namespace Tests\Concurrency\Actors;

use App\Actions\CheckIn\CheckInCompetitionEntryMemberAction;
use App\Models\Competition;
use App\Models\CompetitionEntryMember;

/**
 * Acredita a un integrante con la Action real (autocommit). Si cambia la
 * acreditación, la Action reconcilia las mesas del torneo inmediatamente,
 * en este mismo proceso (TableAllocationScheduler::afterCommit fuera de
 * una transacción).
 *
 * Argumentos: competition_id, member_id.
 */
final class CheckInMemberTask implements ActorTask
{
    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        $competition = Competition::query()->findOrFail((int) $arguments['competition_id']);
        $member = CompetitionEntryMember::query()->findOrFail((int) $arguments['member_id']);

        return $context->app->make(CheckInCompetitionEntryMemberAction::class)($competition, $member);
    }
}
