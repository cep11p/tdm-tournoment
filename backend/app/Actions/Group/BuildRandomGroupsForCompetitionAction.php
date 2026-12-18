<?php

namespace App\Actions\Group;

use App\Enums\CompetitionEntryStatus;
use App\Enums\CompetitionType;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\Group;
use App\Support\Competition\CompetitionParticipantLabel;
use App\Support\Competition\CompetitionStructureGuard;
use App\Support\Group\RandomGroupDistributionGuard;
use App\Support\Group\SeededGroupEntriesGuard;
use Illuminate\Support\Collection;
use Illuminate\Validation\ValidationException;

final class BuildRandomGroupsForCompetitionAction
{
    public function __construct(
        private readonly BuildGroupRoundRobinGamesAction $buildGameRoundRobin,
        private readonly BuildGroupRoundRobinTeamTiesAction $buildTeamRoundRobin,
        private readonly PersistGroupEntryAction $persistGroupEntry,
    ) {}

    /**
     * @param  list<int>  $seededEntryIds
     * @return array{
     *     groups_created: int,
     *     players_assigned: int,
     *     games_created: int,
     *     team_ties_created: int,
     *     groups: Collection<int, Group>,
     * }
     */
    public function __invoke(Competition $competition, int $groupsCount, array $seededEntryIds = []): array
    {
        $entries = $competition->entries()
            ->where('status', CompetitionEntryStatus::Active)
            ->orderBy('id')
            ->with('members')
            ->get();

        $entryCount = $entries->count();

        if ($entryCount === 0) {
            throw ValidationException::withMessages([
                'competition' => [CompetitionParticipantLabel::registeredNone($competition)],
            ]);
        }

        if ($entryCount < 2) {
            throw ValidationException::withMessages([
                'competition' => [CompetitionParticipantLabel::minimumForGroups($competition)],
            ]);
        }

        if ($groupsCount > $entryCount) {
            throw ValidationException::withMessages([
                'groups_count' => [
                    CompetitionParticipantLabel::exceedsGroupCount($competition),
                ],
            ]);
        }

        RandomGroupDistributionGuard::ensureValid($entryCount, $groupsCount);

        $competition->refresh();
        CompetitionStructureGuard::ensureGroupCountAllowsKnockout($competition, $groupsCount);

        $eligibleEntryIds = $entries
            ->map(static fn ($entry): int => (int) $entry->id)
            ->all();
        $validatedSeededEntryIds = SeededGroupEntriesGuard::ensureValid(
            $eligibleEntryIds,
            $seededEntryIds,
            $groupsCount,
        );

        $type = $competition->type instanceof CompetitionType
            ? $competition->type
            : CompetitionType::from((string) $competition->type);

        $groupSizes = $this->calculateBalancedGroupSizes($entryCount, $groupsCount);
        [$groups, $assignments] = $this->distributeEntries(
            $competition,
            $entries,
            $validatedSeededEntryIds,
            $groupsCount,
            $groupSizes,
        );

        $this->persistGroupEntry->insertMany($assignments);

        $createdGroups = Group::query()
            ->whereIn('id', $groups->pluck('id'))
            ->with([
                'groupEntries.competitionEntry.members.player:id,first_name,last_name,nickname',
            ])
            ->orderBy('id')
            ->get();

        $gamesCreated = 0;
        $teamTiesCreated = 0;

        foreach ($createdGroups as $group) {
            if ($group->groupEntries->count() < 2) {
                continue;
            }

            if ($type === CompetitionType::Team) {
                if ($group->teamTies()->exists()) {
                    continue;
                }

                $teamTiesCreated += ($this->buildTeamRoundRobin)($group)->count();

                continue;
            }

            if ($group->games()->exists()) {
                continue;
            }

            $gamesCreated += ($this->buildGameRoundRobin)($group)->count();
        }

        return [
            'groups_created' => $groupsCount,
            'players_assigned' => $entryCount,
            'games_created' => $gamesCreated,
            'team_ties_created' => $teamTiesCreated,
            'groups' => $createdGroups,
        ];
    }

    /**
     * @return array<int, int>
     */
    private function calculateBalancedGroupSizes(int $playerCount, int $groupsCount): array
    {
        $baseSize = intdiv($playerCount, $groupsCount);
        $remainder = $playerCount % $groupsCount;
        $sizes = [];

        for ($index = 0; $index < $groupsCount; $index++) {
            $sizes[] = $baseSize + ($index < $remainder ? 1 : 0);
        }

        return $sizes;
    }

    /**
     * @param  Collection<int, CompetitionEntry>  $entries
     * @param  list<int>  $seededEntryIds
     * @param  array<int, int>  $groupSizes
     * @return array{0: Collection<int, Group>, 1: Collection<int, array{group: Group, entry: CompetitionEntry}>}
     */
    private function distributeEntries(
        Competition $competition,
        Collection $entries,
        array $seededEntryIds,
        int $groupsCount,
        array $groupSizes,
    ): array {
        $entriesById = $entries->keyBy(static fn ($entry): int => (int) $entry->id);
        $seededEntries = collect($seededEntryIds)
            ->map(static fn (int $entryId) => $entriesById->get($entryId))
            ->filter()
            ->values();
        $seededLookup = array_fill_keys($seededEntryIds, true);

        $remainingEntries = $entries
            ->reject(static fn ($entry): bool => isset($seededLookup[(int) $entry->id]))
            ->values()
            ->shuffle()
            ->values();

        $groups = collect();
        $assignments = collect();
        $remainingOffset = 0;

        for ($groupIndex = 0; $groupIndex < $groupsCount; $groupIndex++) {
            $group = Group::query()->create([
                'competition_id' => $competition->id,
                'name' => $this->groupNameForIndex($groupIndex),
            ]);

            $groups->push($group);
            $slotsRemaining = $groupSizes[$groupIndex];

            if ($groupIndex < $seededEntries->count()) {
                $assignments->push([
                    'group' => $group,
                    'entry' => $seededEntries[$groupIndex],
                    'is_seeded' => true,
                ]);
                $slotsRemaining--;
            }

            for ($slot = 0; $slot < $slotsRemaining; $slot++) {
                $assignments->push([
                    'group' => $group,
                    'entry' => $remainingEntries[$remainingOffset],
                ]);

                $remainingOffset++;
            }
        }

        return [$groups, $assignments];
    }

    private function groupNameForIndex(int $index): string
    {
        $groupNumber = $index + 1;

        if ($groupNumber <= 26) {
            return sprintf('Grupo %s', chr(64 + $groupNumber));
        }

        return sprintf('Grupo %d', $groupNumber);
    }
}
