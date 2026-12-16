<?php

namespace App\Support\Competition;

use App\Models\Group;
use App\Support\Group\GroupStandingsResult;

/**
 * Datos ya resueltos de un grupo para el recurso público.
 * El cálculo de posiciones se hace una sola vez por grupo.
 */
final class PublicCompetitionGroupView
{
    public function __construct(
        public readonly Group $group,
        public readonly GroupStandingsResult $standings,
        public readonly int $qualifiedPerGroup,
        public readonly bool $scheduleComplete,
        public readonly bool $provisional,
    ) {}
}
