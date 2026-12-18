<?php

namespace Tests\Feature\Group;

use App\Actions\Group\PersistGroupEntryAction;
use App\Enums\CompetitionEntryStatus;
use App\Enums\GroupPlayerStatus;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\CompetitionEntryMember;
use App\Models\Group;
use App\Models\GroupEntry;
use App\Models\Player;
use Illuminate\Support\Facades\DB;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

class GroupEntryTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    public function test_manual_assignment_creates_group_entry(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        [$player] = $context->createPlayers(1);
        $context->registerPlayer($competition, $player);
        $group = $context->createGroup($competition);

        $context->assignPlayerToGroupViaApi($group, $player)->assertCreated();

        $this->assertDatabaseCount('group_entries', 1);
    }

    public function test_group_entry_links_player_via_competition_entry(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        [$player] = $context->createPlayers(1);
        $context->registerPlayer($competition, $player);
        $group = $context->createGroup($competition);

        $context->assignPlayerToGroupViaApi($group, $player)->assertCreated();

        $entry = CompetitionEntry::query()->sole();
        $groupEntry = GroupEntry::query()->sole();
        $member = CompetitionEntryMember::query()->sole();

        $this->assertSame($entry->id, $groupEntry->competition_entry_id);
        $this->assertSame($player->id, $member->player_id);
        $this->assertSame($group->id, $groupEntry->group_id);
    }

    public function test_group_entry_points_to_correct_competition_entry(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        [$player] = $context->createPlayers(1);
        $context->registerPlayer($competition, $player);
        $group = $context->createGroup($competition);

        $context->assignPlayerToGroupViaApi($group, $player)->assertCreated();

        $entry = CompetitionEntry::query()->sole();
        $groupEntry = GroupEntry::query()->sole();

        $this->assertSame($competition->id, $groupEntry->competition_id);
        $this->assertSame($entry->id, $groupEntry->competition_entry_id);
        $this->assertSame($entry->competition_id, $groupEntry->competition_id);
    }

    public function test_cannot_assign_entry_from_another_competition(): void
    {
        $context = $this->tournamentContext();
        $competitionA = $context->createCompetition();
        $competitionB = $context->createCompetition();
        [$playerA, $playerB] = $context->createPlayers(2);
        $context->registerPlayer($competitionA, $playerA);
        $context->registerPlayer($competitionB, $playerB);
        $groupA = $context->createGroup($competitionA);

        $response = $context->assignPlayerToGroupViaApi($groupA, $playerB);

        $response
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['player_id']);

        $this->assertDatabaseCount('group_entries', 0);
    }

    public function test_same_entry_cannot_be_in_two_groups_of_same_competition(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        [$player] = $context->createPlayers(1);
        $context->registerPlayer($competition, $player);
        $groupA = $context->createGroup($competition, 'Grupo A');
        $groupB = $context->createGroup($competition, 'Grupo B');

        $context->assignPlayerToGroupViaApi($groupA, $player)->assertCreated();

        $response = $context->assignPlayerToGroupViaApi($groupB, $player);

        $response
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['player_id']);

        $this->assertDatabaseCount('group_entries', 1);
    }

    public function test_same_entry_cannot_be_duplicated_in_same_group(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        [$player] = $context->createPlayers(1);
        $context->registerPlayer($competition, $player);
        $group = $context->createGroup($competition);

        $context->assignPlayerToGroupViaApi($group, $player)->assertCreated();

        $response = $context->assignPlayerToGroupViaApi($group, $player);

        $response
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['player_id']);

        $this->assertDatabaseCount('group_entries', 1);
    }

    public function test_random_generation_creates_one_group_entry_per_entry(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(8);
        $context->registerPlayers($competition, $players);

        $context->generateRandomGroups($competition, groupsCount: 2)->assertCreated();

        $this->assertDatabaseCount('competition_entries', 8);
        $this->assertDatabaseCount('group_entries', 8);
    }

    public function test_regeneration_rebuilds_group_entries(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $competition->update(['qualified_per_group' => 3]);
        $players = $context->createPlayers(6);
        $context->registerPlayers($competition, $players);

        $context->generateRandomGroups($competition, groupsCount: 2)->assertCreated();
        $originalEntryIds = GroupEntry::query()->pluck('competition_entry_id')->sort()->values()->all();

        $context->regenerateRandomGroups($competition, groupsCount: 3)->assertCreated();

        $this->assertDatabaseCount('group_entries', 6);
        $this->assertSame(
            $originalEntryIds,
            GroupEntry::query()->pluck('competition_entry_id')->sort()->values()->all(),
        );
    }

    public function test_withdrawn_updates_group_entry(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithRoundRobin($context, playerCount: 3);
        $group = $setup['group'];
        $player = $setup['players'][0];
        $entry = CompetitionEntryMember::query()
            ->where('player_id', $player->id)
            ->where('competition_id', $group->competition_id)
            ->value('competition_entry_id');

        $this->postJson($context->apiUrl("groups/{$group->id}/player-status"), [
            'player_id' => $player->id,
            'status' => 'withdrawn',
            'reason' => 'no_show',
            'notes' => 'No se presentó',
        ])->assertCreated();

        $this->assertDatabaseHas('group_entries', [
            'group_id' => $group->id,
            'competition_entry_id' => $entry,
            'status' => GroupPlayerStatus::Withdrawn->value,
            'status_reason' => 'no_show',
            'status_notes' => 'No se presentó',
        ]);
    }

    public function test_disqualified_updates_group_entry(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithRoundRobin($context, playerCount: 3);
        $group = $setup['group'];
        $player = $setup['players'][1];
        $entry = CompetitionEntryMember::query()
            ->where('player_id', $player->id)
            ->where('competition_id', $group->competition_id)
            ->value('competition_entry_id');

        $this->postJson($context->apiUrl("groups/{$group->id}/player-status"), [
            'player_id' => $player->id,
            'status' => 'disqualified',
            'reason' => 'organizer_decision',
            'notes' => 'Conducta antideportiva',
        ])->assertCreated();

        $this->assertDatabaseHas('group_entries', [
            'group_id' => $group->id,
            'competition_entry_id' => $entry,
            'status' => GroupPlayerStatus::Disqualified->value,
            'status_reason' => 'organizer_decision',
        ]);
    }

    public function test_rollback_does_not_leave_partial_group_entries_on_persist_failure(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        [$player] = $context->createPlayers(1);
        $context->registerPlayer($competition, $player);
        $group = $context->createGroup($competition);
        $entry = CompetitionEntry::query()->sole();

        $threw = false;

        try {
            DB::transaction(function () use ($group, $entry): void {
                app(PersistGroupEntryAction::class)($group, $entry);

                throw new \RuntimeException('Simulated failure after group assignment');
            });
        } catch (\RuntimeException) {
            $threw = true;
        }

        $this->assertTrue($threw);
        $this->assertDatabaseCount('group_entries', 0);
    }

    public function test_tournament_test_context_assign_players_to_group_produces_valid_state(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(3);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players);

        $this->assertDatabaseCount('group_entries', 3);
        $this->assertSame(3, $group->groupEntries()->count());
    }

    public function test_assign_without_competition_entry_fails(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        [$player] = $context->createPlayers(1);
        $group = $context->createGroup($competition);

        $response = $context->assignPlayerToGroupViaApi($group, $player);

        $response
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['player_id']);

        $this->assertDatabaseCount('group_entries', 0);
    }

    public function test_persist_group_entry_action_returns_group_entry(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        [$player] = $context->createPlayers(1);
        $context->registerPlayer($competition, $player);
        $group = $context->createGroup($competition);
        $entry = CompetitionEntry::query()->sole();

        $groupEntry = app(PersistGroupEntryAction::class)($group, $entry);

        $this->assertInstanceOf(GroupEntry::class, $groupEntry);
        $this->assertSame($entry->id, $groupEntry->competition_entry_id);
        $this->assertSame($player->id, $entry->fresh()->singlesPlayerId());
    }

    public function test_inactive_competition_entries_are_excluded_from_random_generation(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(3);
        $context->registerPlayers($competition, $players);

        CompetitionEntry::query()
            ->where('competition_id', $competition->id)
            ->orderBy('id')
            ->first()
            ?->update(['status' => CompetitionEntryStatus::Withdrawn]);

        $response = $context->generateRandomGroups($competition, groupsCount: 1);

        $response->assertCreated();
        $this->assertDatabaseCount('group_entries', 2);
    }

    /**
     * @return array{
     *     competition: Competition,
     *     group: Group,
     *     players: array<int, Player>
     * }
     */
    private function createGroupWithRoundRobin(TournamentTestContext $context, int $playerCount): array
    {
        $competition = $context->createCompetition();
        $players = $context->createPlayers($playerCount);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players);
        $context->generateRoundRobin($group)->assertCreated();

        return [
            'competition' => $competition,
            'group' => $group,
            'players' => $players,
        ];
    }
}
