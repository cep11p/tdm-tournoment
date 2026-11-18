<?php

namespace App\Actions\GroupPlayer;

use App\Actions\Group\GenerateGroupRoundRobinGamesAction;
use App\Actions\Group\GenerateGroupRoundRobinTeamTiesAction;
use App\Actions\Group\PersistGroupEntryAction;
use App\Data\Audit\AuditEntry;
use App\Enums\AuditAction;
use App\Enums\GroupPlayerStatus;
use App\Models\Group;
use App\Models\GroupEntry;
use App\Support\Audit\AuditContextBuilder;
use App\Support\Audit\AuditLogger;
use App\Support\Competition\CompetitionFormatGuard;
use App\Support\Competition\LateGroupMutationGuard;
use App\Support\Competition\ResolveCompetitionEntryForGroup;
use App\Support\Group\GroupActiveEntries;
use App\Support\PlayingTable\TableAllocationScheduler;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Support\Facades\DB;

final class AssignPlayerToGroupAction
{
    public function __construct(
        private readonly AuditLogger $auditLogger,
        private readonly ResolveCompetitionEntryForGroup $resolveCompetitionEntryForGroup,
        private readonly PersistGroupEntryAction $persistGroupEntry,
        private readonly GenerateGroupRoundRobinGamesAction $generateRoundRobin,
        private readonly GenerateGroupRoundRobinTeamTiesAction $generateTeamRoundRobin,
    ) {}

    /**
     * @param  array{group_id: int, player_id?: int, competition_entry_id?: int}  $payload
     */
    public function __invoke(array $payload): GroupEntry
    {
        $group = Group::query()->findOrFail($payload['group_id']);
        $group->loadMissing('competition.tournament');
        TournamentLifecycleGuard::ensureMutableForGroup($group);
        CompetitionFormatGuard::ensureGroupStage($group->competition);
        LateGroupMutationGuard::ensureAllowed($group->competition);

        $entry = ($this->resolveCompetitionEntryForGroup)($group->competition, $payload);

        return DB::transaction(function () use ($group, $entry): GroupEntry {
            $lockedGroup = Group::query()
                ->whereKey($group->id)
                ->lockForUpdate()
                ->firstOrFail();
            $lockedGroup->setRelation('competition', $group->competition);
            $lockedGroup->groupEntries()->lockForUpdate()->get();
            $lockedGroup->games()->lockForUpdate()->get();
            $lockedGroup->teamTies()->lockForUpdate()->get();

            $groupEntry = ($this->persistGroupEntry)($lockedGroup, $entry);
            $groupEntry->load([
                'competitionEntry.members.player:id,first_name,last_name,nickname',
                'competitionEntry.competition',
            ]);

            if ($this->shouldSyncRoundRobin($lockedGroup)) {
                if ($lockedGroup->competition->isTeam()) {
                    ($this->generateTeamRoundRobin)->syncLocked($lockedGroup);
                } else {
                    ($this->generateRoundRobin)->syncLocked($lockedGroup);
                }
            }

            $status = $groupEntry->status ?? GroupPlayerStatus::Active;
            $entryContext = AuditContextBuilder::fromGroupEntry($groupEntry);

            $this->auditLogger->log(new AuditEntry(
                action: AuditAction::GROUP_PLAYER_ASSIGNED,
                logName: 'groups',
                subject: $group,
                context: array_merge(
                    AuditContextBuilder::fromGroup($group),
                    $entryContext,
                ),
                new: [
                    'group_id' => $group->id,
                    'competition_entry_id' => $entry->id,
                    'status' => $status instanceof GroupPlayerStatus ? $status->value : (string) $status,
                    ...$entryContext,
                ],
                summary: [
                    'group_id' => $group->id,
                    'group_name' => $group->name,
                    ...$entryContext,
                ],
            ));

            TableAllocationScheduler::afterCommit((int) $group->competition->tournament_id);

            return $groupEntry;
        });
    }

    /**
     * En equipos solo se completa un fixture ya generado: la generación
     * inicial de enfrentamientos sigue siendo manual.
     */
    private function shouldSyncRoundRobin(Group $group): bool
    {
        if ($group->competition->isTeam() && ! $group->teamTies()->exists()) {
            return false;
        }

        return GroupActiveEntries::requiresSchedule($group);
    }
}
