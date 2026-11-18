<?php

namespace App\Actions\Group;

use App\Data\Audit\AuditEntry;
use App\Enums\AuditAction;
use App\Models\Competition;
use App\Models\Group;
use App\Support\Audit\AuditContextBuilder;
use App\Support\Audit\AuditLogger;
use App\Support\Competition\CompetitionFormatGuard;
use App\Support\Competition\CompetitionStructureGuard;
use App\Support\PlayingTable\TableAllocationScheduler;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class GenerateRandomGroupsForCompetitionAction
{
    public function __construct(
        private readonly BuildRandomGroupsForCompetitionAction $buildRandomGroups,
        private readonly AuditLogger $auditLogger,
    ) {}

    /**
     * @param  list<int>  $seededEntryIds
     * @return array{
     *     groups_created: int,
     *     players_assigned: int,
     *     games_created: int,
     *     groups: Collection<int, Group>,
     * }
     */
    public function __invoke(Competition $competition, int $groupsCount, array $seededEntryIds = []): array
    {
        $competition->loadMissing('tournament');
        TournamentLifecycleGuard::ensureMutableForCompetition($competition);
        CompetitionFormatGuard::ensureGroupStage($competition);
        CompetitionStructureGuard::ensureEditable($competition);

        if ($competition->groups()->exists()) {
            throw ValidationException::withMessages([
                'competition' => ['La competencia ya tiene grupos configurados.'],
            ]);
        }

        return DB::transaction(function () use ($competition, $groupsCount, $seededEntryIds): array {
            $result = ($this->buildRandomGroups)($competition, $groupsCount, $seededEntryIds);

            $this->auditLogger->log(new AuditEntry(
                action: AuditAction::GROUPS_GENERATED,
                logName: 'groups',
                subject: $competition,
                context: AuditContextBuilder::fromCompetition($competition),
                new: [
                    'groups_count' => $result['groups_created'],
                    'games_count' => $result['games_created'],
                    'team_ties_count' => $result['team_ties_created'],
                ],
                summary: [
                    'requested_groups_count' => $groupsCount,
                    'seeded_entry_ids' => $seededEntryIds,
                    'groups_created' => $result['groups_created'],
                    'players_assigned' => $result['players_assigned'],
                    'games_created' => $result['games_created'],
                    'team_ties_created' => $result['team_ties_created'],
                ],
            ));

            TableAllocationScheduler::afterCommit((int) $competition->tournament_id);

            return $result;
        });
    }
}
