<?php

namespace Tests\Feature\Group;

use App\Enums\CompetitionEntryStatus;
use App\Models\CompetitionEntry;
use App\Models\CompetitionEntryMember;
use App\Models\Group;
use App\Models\GroupEntry;
use App\Support\Group\GroupSheetNumbering;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

class GroupSheetPositionLifecycleTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    public function test_seed_with_highest_competition_entry_id_occupies_position_and_sheet_number_one(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(8);
        $context->registerPlayers($competition, $players);
        $seededId = (int) $competition->entries()->orderByDesc('id')->value('id');

        $context->generateRandomGroups($competition, groupsCount: 2, seededEntryIds: [$seededId])
            ->assertCreated();

        $seeded = GroupEntry::query()->where('competition_entry_id', $seededId)->sole();
        $this->assertTrue($seeded->is_seeded);
        $this->assertSame(1, $seeded->sheet_position);

        $payload = $this->getJson($context->apiUrl("groups/{$seeded->group_id}/print"))
            ->assertOk()
            ->json('data');

        $printed = collect($payload['participants'])->firstWhere('competition_entry_id', $seededId);
        $this->assertSame(1, $printed['sheet_number']);
        $this->assertSame(1, $payload['participants'][0]['sheet_number']);
        $this->assertSame($seededId, $payload['participants'][0]['competition_entry_id']);
    }

    public function test_several_seeds_occupy_position_one_of_distinct_groups(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(12);
        $context->registerPlayers($competition, $players);
        $seededIds = $competition->entries()
            ->orderBy('id')
            ->limit(4)
            ->pluck('id')
            ->map(fn (mixed $id): int => (int) $id)
            ->all();

        $context->generateRandomGroups($competition, groupsCount: 4, seededEntryIds: $seededIds)
            ->assertCreated();

        foreach ($seededIds as $seededId) {
            $entry = GroupEntry::query()->where('competition_entry_id', $seededId)->sole();
            $this->assertTrue($entry->is_seeded);
            $this->assertSame(1, $entry->sheet_position);
            $this->assertSame(
                1,
                GroupEntry::query()->where('group_id', $entry->group_id)->where('is_seeded', true)->count(),
            );
        }
    }

    public function test_fewer_seeds_than_groups_leaves_unseeded_groups_without_seed(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(12);
        $context->registerPlayers($competition, $players);
        $seededIds = $competition->entries()
            ->orderBy('id')
            ->limit(2)
            ->pluck('id')
            ->map(fn (mixed $id): int => (int) $id)
            ->all();

        $context->generateRandomGroups($competition, groupsCount: 4, seededEntryIds: $seededIds)
            ->assertCreated();

        $groups = Group::query()->where('competition_id', $competition->id)->orderBy('id')->get();
        $this->assertCount(4, $groups);

        $seededGroups = 0;
        foreach ($groups as $group) {
            $seeds = $group->groupEntries()->where('is_seeded', true)->count();
            $this->assertLessThanOrEqual(1, $seeds);
            $seededGroups += $seeds;
            $this->assertSame(
                $group->groupEntries()->count(),
                $group->groupEntries()->distinct()->count('sheet_position'),
            );
        }

        $this->assertSame(2, $seededGroups);
    }

    public function test_unseeded_random_groups_assign_positions_without_seeds(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(8);
        $context->registerPlayers($competition, $players);

        $context->generateRandomGroups($competition, groupsCount: 2)->assertCreated();

        $this->assertSame(0, GroupEntry::query()->where('competition_id', $competition->id)->where('is_seeded', true)->count());

        foreach (Group::query()->where('competition_id', $competition->id)->get() as $group) {
            $positions = $group->groupEntries()->orderBy('id')->pluck('sheet_position')->map(fn ($value): int => (int) $value)->all();
            $this->assertSame(range(1, count($positions)), $positions);
        }
    }

    public function test_manual_groups_assign_positions_by_incorporation_order(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(4);
        $entries = $this->registerSingles($context, $competition, $players);
        $group = $context->createGroup($competition);

        foreach (array_reverse($entries) as $entry) {
            $context->assignEntryToGroupViaApi($group, $entry)->assertCreated();
        }

        $ordered = GroupEntry::query()
            ->where('group_id', $group->id)
            ->orderBy('sheet_position')
            ->get();

        $this->assertSame(
            array_map(fn (CompetitionEntry $entry): int => (int) $entry->id, array_reverse($entries)),
            $ordered->pluck('competition_entry_id')->map(fn ($id): int => (int) $id)->all(),
        );
        $this->assertSame([1, 2, 3, 4], $ordered->pluck('sheet_position')->map(fn ($value): int => (int) $value)->all());
        $this->assertTrue($ordered->every(fn (GroupEntry $entry): bool => $entry->is_seeded === false));
    }

    public function test_regeneration_writes_new_seed_positions(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(8);
        $context->registerPlayers($competition, $players);
        $firstSeed = (int) $competition->entries()->orderBy('id')->value('id');
        $secondSeed = (int) $competition->entries()->orderByDesc('id')->value('id');

        $context->generateRandomGroups($competition, groupsCount: 2, seededEntryIds: [$firstSeed])->assertCreated();
        $context->regenerateRandomGroups($competition, groupsCount: 2, seededEntryIds: [$secondSeed])->assertCreated();

        $seeded = GroupEntry::query()->where('competition_entry_id', $secondSeed)->sole();
        $this->assertTrue($seeded->is_seeded);
        $this->assertSame(1, $seeded->sheet_position);
        $this->assertFalse((bool) GroupEntry::query()->where('competition_entry_id', $firstSeed)->value('is_seeded'));
        $this->assertSame(1, GroupEntry::query()->where('competition_id', $competition->id)->where('is_seeded', true)->count());
    }

    public function test_sheet_position_is_unique_within_group_and_required(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(3);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players);

        $positions = $group->groupEntries()->pluck('sheet_position')->map(fn ($value): int => (int) $value)->all();
        $this->assertSame($positions, array_values(array_unique($positions)));
        $this->assertTrue(collect($positions)->every(fn (int $position): bool => $position >= 1));

        $existing = $group->groupEntries()->orderBy('id')->firstOrFail();
        [$extraPlayer] = $context->createPlayers(1);
        $extraEntry = $context->registerPlayer($competition, $extraPlayer);

        $this->expectException(QueryException::class);
        DB::table('group_entries')->insert([
            'group_id' => $group->id,
            'competition_id' => $competition->id,
            'competition_entry_id' => $extraEntry->id,
            'status' => 'active',
            'is_seeded' => false,
            'sheet_position' => $existing->sheet_position,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public function test_sheet_position_is_required(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(1);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroup($competition);
        $entry = $competition->entries()->sole();

        $this->expectException(QueryException::class);
        DB::table('group_entries')->insert([
            'group_id' => $group->id,
            'competition_id' => $competition->id,
            'competition_entry_id' => $entry->id,
            'status' => 'active',
            'is_seeded' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public function test_late_assignment_appends_at_the_end_even_with_lower_entry_id(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(4);
        $high = $this->createSinglesEntryWithId($competition, $players[0], 90);
        $mid = $this->createSinglesEntryWithId($competition, $players[1], 80);
        $low = $this->createSinglesEntryWithId($competition, $players[2], 10);
        $group = $context->createGroup($competition);

        $context->assignEntryToGroupViaApi($group, $high)->assertCreated();
        $context->assignEntryToGroupViaApi($group, $mid)->assertCreated();
        $context->generateRoundRobin($group)->assertCreated();
        $originalIds = $group->games()->orderBy('id')->pluck('id')->all();

        $context->assignEntryToGroupViaApi($group, $low)->assertCreated();

        $late = GroupEntry::query()->where('competition_entry_id', $low->id)->sole();
        $this->assertSame(3, $late->sheet_position);
        $this->assertFalse($late->is_seeded);
        $this->assertSame($originalIds, $group->games()->whereIn('id', $originalIds)->orderBy('id')->pluck('id')->all());

        $payload = $this->getJson($context->apiUrl("groups/{$group->id}/print"))->assertOk()->json('data');
        $this->assertSame('g3', $payload['sheet_kind']);
        $this->assertSame(
            [90 => 1, 80 => 2, 10 => 3],
            collect($payload['participants'])->mapWithKeys(
                fn (array $participant): array => [$participant['competition_entry_id'] => $participant['sheet_number']],
            )->all(),
        );
    }

    public function test_removing_first_intermediate_or_last_keeps_holes_and_compacts_visible_numbers(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(8);
        $entries = $this->registerSingles($context, $competition, $players);

        $firstGroup = $context->createGroupWithEntries($competition, array_slice($entries, 0, 4), 'Grupo A');
        $context->generateRoundRobin($firstGroup)->assertCreated();
        $context->removeEntryFromGroupViaApi($firstGroup, $entries[0]->id)->assertNoContent();
        $this->assertSame(
            [2, 3, 4],
            GroupEntry::query()->where('group_id', $firstGroup->id)->orderBy('sheet_position')->pluck('sheet_position')->map(fn ($value): int => (int) $value)->all(),
        );
        $this->assertSame(
            [1, 2, 3],
            collect($this->getJson($context->apiUrl("groups/{$firstGroup->id}/print"))->assertOk()->json('data.participants'))
                ->pluck('sheet_number')
                ->all(),
        );

        $middleGroup = $context->createGroupWithEntries($competition, array_slice($entries, 4, 4), 'Grupo B');
        $context->generateRoundRobin($middleGroup)->assertCreated();
        $context->removeEntryFromGroupViaApi($middleGroup, $entries[5]->id)->assertNoContent();
        $this->assertSame(
            [1, 3, 4],
            GroupEntry::query()->where('group_id', $middleGroup->id)->orderBy('sheet_position')->pluck('sheet_position')->map(fn ($value): int => (int) $value)->all(),
        );
        $printMiddle = $this->getJson($context->apiUrl("groups/{$middleGroup->id}/print"))->assertOk()->json('data');
        $this->assertSame('g3', $printMiddle['sheet_kind']);
        $this->assertSame([1, 2, 3], array_column($printMiddle['participants'], 'sheet_number'));
        $this->assertSame(
            [$entries[4]->id, $entries[6]->id, $entries[7]->id],
            array_column($printMiddle['participants'], 'competition_entry_id'),
        );

        $competitionLast = $context->createCompetition();
        $lastEntries = $this->registerSingles($context, $competitionLast, $context->createPlayers(4));
        $lastGroup = $context->createGroupWithEntries($competitionLast, $lastEntries, 'Grupo A');
        $context->generateRoundRobin($lastGroup)->assertCreated();
        $context->removeEntryFromGroupViaApi($lastGroup, $lastEntries[3]->id)->assertNoContent();
        $this->assertSame(
            [1, 2, 3],
            GroupEntry::query()->where('group_id', $lastGroup->id)->orderBy('sheet_position')->pluck('sheet_position')->map(fn ($value): int => (int) $value)->all(),
        );
    }

    public function test_removing_seed_does_not_promote_another_seed(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(8);
        $context->registerPlayers($competition, $players);
        $seededId = (int) $competition->entries()->orderByDesc('id')->value('id');
        $context->generateRandomGroups($competition, groupsCount: 2, seededEntryIds: [$seededId])->assertCreated();

        $seeded = GroupEntry::query()->where('competition_entry_id', $seededId)->sole();
        $groupId = (int) $seeded->group_id;
        $context->removeEntryFromGroupViaApi(Group::query()->findOrFail($groupId), $seededId)->assertNoContent();

        $this->assertSame(0, GroupEntry::query()->where('group_id', $groupId)->where('is_seeded', true)->count());
        $this->assertFalse(
            GroupEntry::query()->where('group_id', $groupId)->orderBy('sheet_position')->get()->contains(
                fn (GroupEntry $entry): bool => $entry->is_seeded,
            ),
        );
    }

    public function test_moving_unseeded_entry_appends_at_destination_end(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(6);
        $entries = $this->registerSingles($context, $competition, $players);
        $source = $context->createGroupWithEntries($competition, array_slice($entries, 0, 3), 'Grupo A');
        $target = $context->createGroupWithEntries($competition, array_slice($entries, 3, 3), 'Grupo B');
        $context->generateRoundRobin($source)->assertCreated();
        $context->generateRoundRobin($target)->assertCreated();

        $moved = $entries[1];
        $context->moveEntryBetweenGroupsViaApi($source, $moved->id, $target)->assertOk();

        $movedEntry = GroupEntry::query()->where('competition_entry_id', $moved->id)->sole();
        $this->assertSame($target->id, (int) $movedEntry->group_id);
        $this->assertSame(4, $movedEntry->sheet_position);
        $this->assertFalse($movedEntry->is_seeded);
        $this->assertSame(
            [1, 3],
            GroupEntry::query()->where('group_id', $source->id)->orderBy('sheet_position')->pluck('sheet_position')->map(fn ($value): int => (int) $value)->all(),
        );
        $this->assertSame(
            [1, 2, 3],
            GroupEntry::query()->where('group_id', $target->id)->where('competition_entry_id', '!=', $moved->id)->orderBy('sheet_position')->pluck('sheet_position')->map(fn ($value): int => (int) $value)->all(),
        );
    }

    public function test_moving_seed_loses_seed_and_appends_even_when_destination_already_has_seed(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(8);
        $context->registerPlayers($competition, $players);
        $seededIds = $competition->entries()
            ->orderByDesc('id')
            ->limit(2)
            ->pluck('id')
            ->map(fn (mixed $id): int => (int) $id)
            ->all();

        $context->generateRandomGroups($competition, groupsCount: 2, seededEntryIds: $seededIds)->assertCreated();

        $sourceSeed = GroupEntry::query()->where('competition_entry_id', $seededIds[0])->sole();
        $targetSeed = GroupEntry::query()->where('competition_entry_id', $seededIds[1])->sole();
        $source = Group::query()->findOrFail($sourceSeed->group_id);
        $target = Group::query()->findOrFail($targetSeed->group_id);
        $sourcePositionsBefore = GroupEntry::query()
            ->where('group_id', $source->id)
            ->where('competition_entry_id', '!=', $seededIds[0])
            ->orderBy('id')
            ->pluck('sheet_position', 'competition_entry_id')
            ->all();
        $targetMax = (int) GroupEntry::query()->where('group_id', $target->id)->max('sheet_position');

        $finished = $source->games()
            ->where(function ($query) use ($seededIds): void {
                $query->where('entry1_id', '!=', $seededIds[0])->where('entry2_id', '!=', $seededIds[0]);
            })
            ->orderBy('id')
            ->first();

        if ($finished !== null) {
            $context->finishGame($finished, $finished->singlesPlayer1())->assertOk();
            $finishedSnapshot = [
                'id' => (int) $finished->id,
                'winner_entry_id' => (int) $finished->fresh()->winner_entry_id,
                'status' => $finished->fresh()->status->value,
            ];
        }

        $context->moveEntryBetweenGroupsViaApi($source, $seededIds[0], $target)->assertOk();

        $moved = GroupEntry::query()->where('competition_entry_id', $seededIds[0])->sole();
        $this->assertFalse($moved->is_seeded);
        $this->assertSame($target->id, (int) $moved->group_id);
        $this->assertSame($targetMax + 1, $moved->sheet_position);
        $this->assertTrue((bool) GroupEntry::query()->where('competition_entry_id', $seededIds[1])->value('is_seeded'));
        $this->assertSame(1, GroupEntry::query()->where('group_id', $target->id)->where('is_seeded', true)->count());
        $this->assertSame(0, GroupEntry::query()->where('group_id', $source->id)->where('is_seeded', true)->count());
        $this->assertSame(
            $sourcePositionsBefore,
            GroupEntry::query()
                ->where('group_id', $source->id)
                ->orderBy('id')
                ->pluck('sheet_position', 'competition_entry_id')
                ->all(),
        );

        if ($finished !== null) {
            $this->assertSame($finishedSnapshot['winner_entry_id'], (int) $finished->fresh()->winner_entry_id);
            $this->assertSame($finishedSnapshot['status'], $finished->fresh()->status->value);
        }
    }

    public function test_withdrawal_and_disqualification_keep_position_and_seed(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(8);
        $context->registerPlayers($competition, $players);
        $seededId = (int) $competition->entries()->orderByDesc('id')->value('id');
        $context->generateRandomGroups($competition, groupsCount: 2, seededEntryIds: [$seededId])->assertCreated();

        $seeded = GroupEntry::query()->where('competition_entry_id', $seededId)->sole();
        $group = Group::query()->findOrFail($seeded->group_id);
        $other = $group->groupEntries()->where('competition_entry_id', '!=', $seededId)->orderBy('sheet_position')->firstOrFail();

        $this->postJson($context->apiUrl("groups/{$group->id}/player-status"), [
            'competition_entry_id' => $other->competition_entry_id,
            'status' => 'withdrawn',
        ])->assertCreated();

        $other->refresh();
        $this->assertSame(2, $other->sheet_position);
        $this->assertFalse($other->is_seeded);

        $this->postJson($context->apiUrl("groups/{$group->id}/player-status"), [
            'competition_entry_id' => $seededId,
            'status' => 'disqualified',
        ])->assertCreated();

        $seeded->refresh();
        $this->assertTrue($seeded->is_seeded);
        $this->assertSame(1, $seeded->sheet_position);
        $this->assertSame('disqualified', $seeded->status->value);

        $print = $this->getJson($context->apiUrl("groups/{$group->id}/print"))->assertOk()->json('data');
        $printedSeed = collect($print['participants'])->firstWhere('competition_entry_id', $seededId);
        $this->assertSame(1, $printedSeed['sheet_number']);
        $this->assertSame('disqualified', $printedSeed['status']);
    }

    public function test_withdrawal_before_fixture_keeps_position_and_numbers_only_actives(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $entries = $this->registerSingles($context, $competition, $context->createPlayers(4));
        $group = $context->createGroupWithEntries($competition, $entries);

        $this->postJson($context->apiUrl("groups/{$group->id}/player-status"), [
            'competition_entry_id' => $entries[1]->id,
            'status' => 'withdrawn',
        ])->assertCreated();

        $withdrawn = GroupEntry::query()->where('competition_entry_id', $entries[1]->id)->sole();
        $this->assertSame(2, $withdrawn->sheet_position);

        $context->generateRoundRobin($group)->assertCreated();

        $payload = $this->getJson($context->apiUrl("groups/{$group->id}/print"))->assertOk()->json('data');
        $this->assertSame('g3', $payload['sheet_kind']);
        $inactive = collect($payload['participants'])->firstWhere('competition_entry_id', $entries[1]->id);
        $this->assertNull($inactive['sheet_number']);
        $this->assertSame(
            [1, 2, 3],
            collect($payload['participants'])->pluck('sheet_number')->filter()->values()->all(),
        );
        $this->assertSame(
            [$entries[0]->id, $entries[2]->id, $entries[3]->id],
            collect($payload['participants'])->filter(fn (array $participant): bool => $participant['sheet_number'] !== null)->pluck('competition_entry_id')->all(),
        );
    }

    public function test_g3_g4_g5_print_and_incremental_growth_keep_official_sheets(): void
    {
        $context = $this->tournamentContext();

        foreach ([3 => 'g3', 4 => 'g4', 5 => 'g5'] as $size => $kind) {
            $competition = $context->createCompetition();
            $players = $this->createAndRegisterPlayers($context, $competition, $size);
            $group = $context->createGroupWithPlayers($competition, $players);
            $context->generateRoundRobin($group)->assertCreated();
            $payload = $this->getJson($context->apiUrl("groups/{$group->id}/print"))->assertOk()->json('data');
            $this->assertSame($kind, $payload['sheet_kind']);
            $this->assertSame(range(1, $size), array_column($payload['participants'], 'sheet_number'));
        }

        $competition = $context->createCompetition();
        $players = $this->createAndRegisterPlayers($context, $competition, 3);
        $entries = $competition->entries()->orderBy('id')->get()->all();
        $group = $context->createGroupWithPlayers($competition, $players);
        $context->generateRoundRobin($group)->assertCreated();
        $originalIds = $group->games()->orderBy('id')->pluck('id')->all();

        [$latePlayer] = $context->createPlayers(1);
        $late = $context->registerPlayer($competition, $latePlayer);
        $context->assignEntryToGroupViaApi($group, $late)->assertCreated();
        $this->assertSame(4, GroupEntry::query()->where('competition_entry_id', $late->id)->value('sheet_position'));
        $this->assertSame($originalIds, $group->games()->whereIn('id', $originalIds)->orderBy('id')->pluck('id')->all());
        $this->assertSame('g4', $this->getJson($context->apiUrl("groups/{$group->id}/print"))->assertOk()->json('data.sheet_kind'));

        [$fifthPlayer] = $context->createPlayers(1);
        $fifth = $context->registerPlayer($competition, $fifthPlayer);
        $context->assignEntryToGroupViaApi($group, $fifth)->assertCreated();
        $this->assertSame(5, GroupEntry::query()->where('competition_entry_id', $fifth->id)->value('sheet_position'));
        $this->assertSame('g5', $this->getJson($context->apiUrl("groups/{$group->id}/print"))->assertOk()->json('data.sheet_kind'));
        $this->assertSame($entries[0]->id, $group->groupEntries()->where('sheet_position', 1)->value('competition_entry_id'));
    }

    public function test_groups_of_two_and_six_use_generic_or_berger_numbering_by_position(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groupTwo = $context->createGroupWithPlayers($competition, $this->createAndRegisterPlayers($context, $competition, 2), 'Grupo A');
        $context->generateRoundRobin($groupTwo)->assertCreated();
        $printTwo = $this->getJson($context->apiUrl("groups/{$groupTwo->id}/print"))->assertOk()->json('data');
        $this->assertSame('generic', $printTwo['sheet_kind']);
        $this->assertSame([1, 2], array_column($printTwo['participants'], 'sheet_number'));

        $groupSix = $context->createGroupWithPlayers($competition, $this->createAndRegisterPlayers($context, $competition, 6), 'Grupo B');
        $context->generateRoundRobin($groupSix)->assertCreated();
        $printSix = $this->getJson($context->apiUrl("groups/{$groupSix->id}/print"))->assertOk()->json('data');
        $this->assertSame('generic', $printSix['sheet_kind']);
        $this->assertSame([1, 2, 3, 4, 5, 6], array_column($printSix['participants'], 'sheet_number'));
    }

    public function test_individual_combined_preview_and_pdf_share_sheet_numbers(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(8);
        $context->registerPlayers($competition, $players);
        $seededId = (int) $competition->entries()->orderByDesc('id')->value('id');
        $context->generateRandomGroups($competition, groupsCount: 2, seededEntryIds: [$seededId])->assertCreated();

        $group = Group::query()->whereHas('groupEntries', fn ($query) => $query->where('competition_entry_id', $seededId))->sole();
        $individual = $this->getJson($context->apiUrl("groups/{$group->id}/print"))->assertOk()->json('data');
        $combined = $this->getJson($context->apiUrl("competitions/{$competition->id}/groups/print"))->assertOk()->json('data.sheets');
        $combinedSheet = collect($combined)->firstWhere('group.id', $group->id);

        $this->assertSame(
            array_column($individual['participants'], 'sheet_number'),
            array_column($combinedSheet['participants'], 'sheet_number'),
        );
        $this->assertSame(
            array_column($individual['participants'], 'competition_entry_id'),
            array_column($combinedSheet['participants'], 'competition_entry_id'),
        );
        $this->assertSame($seededId, $individual['participants'][0]['competition_entry_id']);

        foreach ($individual['matches'] as $match) {
            $this->assertSame($match['side1_number'], $match['side1']['sheet_number']);
            $this->assertSame($match['side2_number'], $match['side2']['sheet_number']);
        }

        $this->get($context->apiUrl("groups/{$group->id}/print/pdf"))
            ->assertOk()
            ->assertHeader('content-type', 'application/pdf');
        $this->get($context->apiUrl("competitions/{$competition->id}/groups/print/pdf"))
            ->assertOk();
    }

    public function test_reconciliation_is_idempotent_and_referees_stay_deterministic(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $group = $context->createGroupWithPlayers($competition, $this->createAndRegisterPlayers($context, $competition, 4));
        $context->generateRoundRobin($group)->assertCreated();
        $ids = $group->games()->orderBy('id')->pluck('id')->all();

        $context->generateRoundRobin($group)->assertCreated()->assertJsonCount(0, 'data');
        $this->assertSame($ids, $group->games()->orderBy('id')->pluck('id')->all());

        $first = $this->getJson($context->apiUrl("groups/{$group->id}/print"))->assertOk()->json('data.matches');
        $second = $this->getJson($context->apiUrl("groups/{$group->id}/print"))->assertOk()->json('data.matches');
        $this->assertSame(
            array_column($first, 'referee_number'),
            array_column($second, 'referee_number'),
        );
        $this->assertSame(
            array_column($first, 'game_id'),
            array_column($second, 'game_id'),
        );
    }

    public function test_doubles_seed_persists_position_one(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createDoublesCompetition();
        $players = $context->createPlayers(8);
        $entries = $context->registerPairs($competition, [
            [$players[0], $players[1]],
            [$players[2], $players[3]],
            [$players[4], $players[5]],
            [$players[6], $players[7]],
        ]);
        $seededId = (int) $entries[3]->id;

        $context->generateRandomGroups($competition, groupsCount: 2, seededEntryIds: [$seededId])->assertCreated();

        $seeded = GroupEntry::query()->where('competition_entry_id', $seededId)->sole();
        $this->assertTrue($seeded->is_seeded);
        $this->assertSame(1, $seeded->sheet_position);

        $payload = $this->getJson($context->apiUrl("groups/{$seeded->group_id}/print"))->assertOk()->json('data');
        $this->assertSame(1, collect($payload['participants'])->firstWhere('competition_entry_id', $seededId)['sheet_number']);
    }

    public function test_teams_persist_seed_and_position_and_keep_move_restriction(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createTeamCompetition(4);
        $entries = $context->registerTeams($competition, 6, 4);
        $seededId = (int) $entries[5]->id;

        $context->generateRandomGroups($competition, groupsCount: 2, seededEntryIds: [$seededId])->assertCreated();

        $seeded = GroupEntry::query()->where('competition_entry_id', $seededId)->sole();
        $this->assertTrue($seeded->is_seeded);
        $this->assertSame(1, $seeded->sheet_position);

        $group = Group::query()->findOrFail($seeded->group_id);
        $other = Group::query()->where('competition_id', $competition->id)->where('id', '!=', $group->id)->firstOrFail();
        $member = $group->groupEntries()->where('is_seeded', false)->firstOrFail();

        $context->moveEntryBetweenGroupsViaApi($group, (int) $member->competition_entry_id, $other)
            ->assertUnprocessable();
        $context->removeEntryFromGroupViaApi($group, (int) $member->competition_entry_id)
            ->assertUnprocessable();

        $this->assertTrue($group->teamTies()->exists());
        $this->assertSame(
            GroupSheetNumbering::forGroup($group),
            GroupSheetNumbering::forGroup($group->fresh()),
        );
    }

    public function test_inactive_entries_are_considered_when_appending(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $entries = $this->registerSingles($context, $competition, $context->createPlayers(4));
        $group = $context->createGroupWithEntries($competition, array_slice($entries, 0, 3));
        $context->generateRoundRobin($group)->assertCreated();

        $this->postJson($context->apiUrl("groups/{$group->id}/player-status"), [
            'competition_entry_id' => $entries[2]->id,
            'status' => 'withdrawn',
        ])->assertCreated();

        $context->assignEntryToGroupViaApi($group, $entries[3])->assertCreated();

        $this->assertSame(4, (int) GroupEntry::query()->where('competition_entry_id', $entries[3]->id)->value('sheet_position'));
        $this->assertSame(3, (int) GroupEntry::query()->where('competition_entry_id', $entries[2]->id)->value('sheet_position'));
    }

    /**
     * @param  array<int, mixed>  $players
     * @return list<CompetitionEntry>
     */
    private function registerSingles(TournamentTestContext $context, $competition, array $players): array
    {
        $context->registerPlayers($competition, $players);

        return $competition->entries()->orderBy('id')->get()->all();
    }

    /**
     * @return array<int, mixed>
     */
    private function createAndRegisterPlayers(TournamentTestContext $context, $competition, int $count): array
    {
        $players = $context->createPlayers($count);
        $context->registerPlayers($competition, $players);

        return $players;
    }

    private function createSinglesEntryWithId($competition, $player, int $id): CompetitionEntry
    {
        $entry = CompetitionEntry::query()->create([
            'id' => $id,
            'competition_id' => $competition->id,
            'status' => CompetitionEntryStatus::Active,
        ]);

        CompetitionEntryMember::query()->create([
            'competition_entry_id' => $entry->id,
            'competition_id' => $competition->id,
            'player_id' => $player->id,
            'member_order' => 1,
        ]);

        return $entry->load('members.player');
    }
}
