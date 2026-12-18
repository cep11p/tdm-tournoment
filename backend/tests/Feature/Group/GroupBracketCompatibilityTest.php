<?php

namespace Tests\Feature\Group;

use App\Enums\CompetitionEntryStatus;
use App\Enums\GameStatus;
use App\Enums\GroupPlayerStatus;
use App\Enums\TeamTieModality;
use App\Enums\TeamTieStatus;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\CompetitionEntryMember;
use App\Models\Game;
use App\Models\GameSet;
use App\Models\Group;
use App\Models\GroupEntry;
use App\Models\Player;
use App\Models\TeamTie;
use App\Models\TeamTieGame;
use Illuminate\Testing\TestResponse;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

class GroupBracketCompatibilityTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    public function test_random_generation_rejects_three_groups_when_two_qualify(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->singlesCompetition($context, players: 6);

        $context->generateRandomGroups($competition, groupsCount: 3)
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['groups_count'])
            ->assertJsonPath('errors.groups_count.0', $this->message(3));

        $this->assertSame(0, Group::query()->where('competition_id', $competition->id)->count());
        $this->assertSame(0, Game::query()->where('competition_id', $competition->id)->count());
    }

    public function test_random_generation_accepts_four_groups_when_two_qualify(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->singlesCompetition($context, players: 8);

        $context->generateRandomGroups($competition, groupsCount: 4)
            ->assertCreated()
            ->assertJsonPath('groups_created', 4);

        $this->assertSame(4, Group::query()->where('competition_id', $competition->id)->count());
        $this->assertGreaterThan(0, Game::query()->where('competition_id', $competition->id)->count());
    }

    public function test_random_generation_keeps_three_groups_when_three_qualify(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->singlesCompetition($context, players: 6, qualifiedPerGroup: 3);

        $context->generateRandomGroups($competition, groupsCount: 3)
            ->assertCreated()
            ->assertJsonPath('groups_created', 3);
    }

    public function test_incompatible_regeneration_keeps_existing_groups_and_games(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->singlesCompetition($context, players: 6);

        $context->generateRandomGroups($competition, groupsCount: 2)->assertCreated();

        $groupIds = $this->ids($competition, Group::class);
        $gameIds = $this->ids($competition, Game::class);

        $context->regenerateRandomGroups($competition, groupsCount: 3)
            ->assertUnprocessable()
            ->assertJsonPath('errors.groups_count.0', $this->message(3));

        $this->assertSame($groupIds, $this->ids($competition, Group::class));
        $this->assertSame($gameIds, $this->ids($competition, Game::class));
    }

    public function test_manual_setup_can_pass_through_three_groups_and_add_a_fourth(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->singlesCompetition($context, players: 8);
        $players = $competition->entries()->orderBy('id')->get()
            ->map(fn ($entry) => $entry->members->first()->player)
            ->all();

        $groups = [];

        foreach (['A', 'B', 'C'] as $index => $letter) {
            $groupId = (int) $context->createGroupViaApi($competition, "Grupo {$letter}")
                ->assertCreated()
                ->json('data.id');
            $group = Group::query()->findOrFail($groupId);
            $context->assignPlayersToGroup($group, array_slice($players, $index * 2, 2));
            $groups[] = $group;
        }

        $context->generateRoundRobin($groups[0])->assertCreated();

        $game = Game::query()->where('group_id', $groups[0]->id)->firstOrFail();
        $this->assertSame(GameStatus::Pending, $game->status);

        $context->createGroupViaApi($competition, 'Grupo D')->assertCreated();
        $this->assertSame(4, Group::query()->where('competition_id', $competition->id)->count());
        $this->assertSame(GameStatus::Pending, $game->fresh()->status);
    }

    public function test_first_group_set_is_rejected_until_the_group_count_is_corrected(): void
    {
        [$context, $competition, $groups] = $this->manualGroups(players: 8, groups: 3);
        $context->generateRoundRobin($groups[0])->assertCreated();
        $game = Game::query()->where('group_id', $groups[0]->id)->firstOrFail();

        $context->recordSet($game, 1, 11, 5)
            ->assertUnprocessable()
            ->assertJsonPath('errors.game.0', $this->message(3));

        $this->assertSame(0, GameSet::query()->where('game_id', $game->id)->count());
        $this->assertSame(GameStatus::Pending, $game->fresh()->status);
        $this->assertNull($game->fresh()->winner_entry_id);

        $groupId = (int) $context->createGroupViaApi($competition, 'Grupo D')
            ->assertCreated()
            ->json('data.id');
        $context->assignPlayersToGroup(
            Group::query()->findOrFail($groupId),
            array_slice($this->playersOf($competition), 6, 2),
        );

        $context->recordSet($game->fresh(), 1, 11, 5)->assertOk();
        $this->assertSame(1, GameSet::query()->where('game_id', $game->id)->count());
    }

    public function test_rejected_first_set_still_allows_regenerating_groups(): void
    {
        [$context, $competition, $groups] = $this->manualGroups(players: 8, groups: 3);
        $context->generateRoundRobin($groups[0])->assertCreated();
        $game = Game::query()->where('group_id', $groups[0]->id)->firstOrFail();

        $context->recordSet($game, 1, 11, 5)->assertUnprocessable();

        $context->regenerateRandomGroups($competition, groupsCount: 4)->assertCreated();
        $this->assertSame(4, Group::query()->where('competition_id', $competition->id)->count());
    }

    public function test_first_group_set_is_accepted_when_the_group_count_is_compatible(): void
    {
        [$context, , $groups] = $this->manualGroups(players: 4, groups: 2);
        $context->generateRoundRobin($groups[0])->assertCreated();
        $game = Game::query()->where('group_id', $groups[0]->id)->firstOrFail();

        $context->recordSet($game, 1, 11, 5)->assertOk();
        $this->assertSame(1, GameSet::query()->where('game_id', $game->id)->count());
    }

    public function test_first_group_set_keeps_working_when_three_qualify(): void
    {
        [$context, , $groups] = $this->manualGroups(players: 6, groups: 3, qualifiedPerGroup: 3);
        $context->generateRoundRobin($groups[0])->assertCreated();
        $game = Game::query()->where('group_id', $groups[0]->id)->firstOrFail();

        $context->recordSet($game, 1, 11, 5)->assertOk();
    }

    public function test_knockout_set_is_not_blocked_by_the_group_rule(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $players = $context->createPlayers(2);
        $context->registerPlayers($competition, $players);
        $game = $context->createManualGame($competition, $players[0], $players[1]);

        $context->recordSet($game, 1, 11, 5)->assertOk();
        $this->assertNull($game->fresh()->group_id);
    }

    public function test_later_sets_are_not_blocked_after_the_structure_is_locked(): void
    {
        [$context, $competition, $groups] = $this->manualGroups(players: 4, groups: 2, setsToWin: 2);
        $context->generateRoundRobin($groups[0])->assertCreated();
        $game = Game::query()->where('group_id', $groups[0]->id)->firstOrFail();

        $context->recordSet($game, 1, 11, 5)->assertOk();
        $this->assertSame(GameStatus::InProgress, $game->fresh()->status);

        $context->createGroupViaApi($competition, 'Grupo C')->assertCreated();
        $this->assertSame(3, Group::query()->where('competition_id', $competition->id)->count());

        $context->recordSet($game->fresh(), 2, 11, 5)->assertOk();
        $this->assertSame(GameStatus::Finished, $game->fresh()->status);
    }

    public function test_withdrawal_after_the_structure_is_locked_still_finishes_open_games(): void
    {
        [$context, $competition, $groups] = $this->manualGroups(players: 8, groups: 2);
        $context->generateRoundRobin($groups[0])->assertCreated();
        $context->generateRoundRobin($groups[1])->assertCreated();
        $started = Game::query()->where('group_id', $groups[0]->id)->firstOrFail();

        $context->recordSet($started, 1, 11, 5)->assertOk();
        $context->createGroupViaApi($competition, 'Grupo C')->assertCreated();

        $pending = Game::query()->where('group_id', $groups[1]->id)->firstOrFail();
        $this->withdraw($context, $groups[1], $this->playerIdInGroup($groups[1]))->assertCreated();

        $this->assertSame(GameStatus::Finished, $pending->fresh()->status);
    }

    public function test_withdrawal_that_would_finish_games_is_rejected_without_partial_changes(): void
    {
        [$context, , $groups] = $this->manualGroups(players: 6, groups: 3);
        $context->generateRoundRobin($groups[0])->assertCreated();
        $game = Game::query()->where('group_id', $groups[0]->id)->firstOrFail();
        $playerId = $this->playerIdInGroup($groups[0]);

        $this->withdraw($context, $groups[0], $playerId)
            ->assertUnprocessable()
            ->assertJsonPath('errors.group.0', $this->message(3));

        $this->assertSame(GameStatus::Pending, $game->fresh()->status);
        $this->assertNull($game->fresh()->winner_entry_id);
        $this->assertSame(
            GroupPlayerStatus::Active,
            GroupEntry::query()->where('group_id', $groups[0]->id)->firstOrFail()->status,
        );
    }

    public function test_withdrawal_finishes_games_when_the_group_count_is_compatible(): void
    {
        [$context, , $groups] = $this->manualGroups(players: 4, groups: 2);
        $context->generateRoundRobin($groups[0])->assertCreated();
        $game = Game::query()->where('group_id', $groups[0]->id)->firstOrFail();

        $this->withdraw($context, $groups[0], $this->playerIdInGroup($groups[0]))->assertCreated();

        $this->assertSame(GameStatus::Finished, $game->fresh()->status);
        $this->assertNotNull($game->fresh()->winner_entry_id);
    }

    public function test_withdrawal_without_open_games_does_not_freeze_the_structure(): void
    {
        [$context, $competition, $groups] = $this->manualGroups(players: 6, groups: 3);

        $this->withdraw($context, $groups[0], $this->playerIdInGroup($groups[0]))->assertCreated();

        $this->assertSame(0, Game::query()->where('competition_id', $competition->id)->count());
        $context->regenerateRandomGroups($competition, groupsCount: 2)->assertCreated();
    }

    public function test_doubles_first_set_uses_the_same_group_count_rule(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createDoublesCompetition();
        $players = $context->createPlayers(12);
        $entries = $context->registerPairs($competition, array_chunk($players, 2));
        $groups = [];

        foreach (array_chunk($entries, 2) as $index => $pair) {
            $groups[] = $context->createGroupWithEntries($competition, $pair, 'Grupo '.chr(65 + $index));
        }

        $context->generateRoundRobin($groups[0])->assertCreated();
        $game = Game::query()->where('group_id', $groups[0]->id)->firstOrFail();

        $context->recordSet($game, 1, 11, 5)
            ->assertUnprocessable()
            ->assertJsonPath('errors.game.0', $this->message(3));

        $this->assertSame(0, GameSet::query()->where('game_id', $game->id)->count());
        $this->assertSame(GameStatus::Pending, $game->fresh()->status);
    }

    public function test_team_rubber_without_group_id_uses_the_tie_group(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createTeamCompetition(2);
        $entries = $context->registerTeams($competition, 6, 2);
        $groups = [];

        foreach (array_chunk($entries, 2) as $index => $pair) {
            $groups[] = $context->createGroupWithEntries($competition, $pair, 'Grupo '.chr(65 + $index));
        }

        $context->generateTeamRoundRobin($groups[0])->assertCreated();

        $teamTie = TeamTie::query()->where('group_id', $groups[0]->id)->firstOrFail();
        $rubber = TeamTieGame::query()
            ->where('team_tie_id', $teamTie->id)
            ->where('slot_order', 1)
            ->firstOrFail();
        $game = $rubber->game()->firstOrFail();

        $this->assertNull($game->group_id);
        $this->assertSame($groups[0]->id, $teamTie->group_id);
        $this->lineup($context, $rubber, $entries);

        $context->recordSet($game, 1, 11, 5)
            ->assertUnprocessable()
            ->assertJsonPath('errors.game.0', $this->message(3));

        $this->assertSame(0, GameSet::query()->where('game_id', $game->id)->count());
        $this->assertSame(GameStatus::Pending, $game->fresh()->status);
        $this->assertSame(TeamTieStatus::Pending, $teamTie->fresh()->status);
    }

    private function singlesCompetition(
        TournamentTestContext $context,
        int $players,
        int $qualifiedPerGroup = 2,
        int $setsToWin = 1,
    ): Competition {
        $competition = $context->createCompetition($setsToWin);
        $competition->update(['qualified_per_group' => $qualifiedPerGroup]);
        $context->registerPlayers($competition, $context->createPlayers($players));

        return $competition;
    }

    /**
     * @return array{0: TournamentTestContext, 1: Competition, 2: list<Group>}
     */
    private function manualGroups(
        int $players,
        int $groups,
        int $qualifiedPerGroup = 2,
        int $setsToWin = 1,
    ): array {
        $context = $this->tournamentContext();
        $competition = $this->singlesCompetition($context, $players, $qualifiedPerGroup, $setsToWin);
        $assigned = array_slice($this->playersOf($competition), 0, $groups * 2);
        $created = [];

        foreach (array_chunk($assigned, 2) as $index => $pair) {
            $group = $context->createGroup($competition, 'Grupo '.chr(65 + $index));
            $context->assignPlayersToGroup($group, $pair);
            $created[] = $group;
        }

        return [$context, $competition, $created];
    }

    /**
     * @return list<Player>
     */
    private function playersOf(Competition $competition): array
    {
        return $competition->entries()
            ->where('status', CompetitionEntryStatus::Active)
            ->orderBy('id')
            ->with('members.player')
            ->get()
            ->map(fn (CompetitionEntry $entry) => $entry->members->first()->player)
            ->all();
    }

    private function playerIdInGroup(Group $group): int
    {
        $entryId = (int) GroupEntry::query()
            ->where('group_id', $group->id)
            ->orderBy('id')
            ->value('competition_entry_id');

        return (int) CompetitionEntryMember::query()
            ->where('competition_entry_id', $entryId)
            ->value('player_id');
    }

    private function withdraw(TournamentTestContext $context, Group $group, int $playerId): TestResponse
    {
        return $this->postJson($context->apiUrl("groups/{$group->id}/player-status"), [
            'player_id' => $playerId,
            'status' => GroupPlayerStatus::Withdrawn->value,
            'reason' => 'no_show',
        ]);
    }

    /**
     * @param  list<CompetitionEntry>  $entries
     */
    private function lineup(TournamentTestContext $context, TeamTieGame $rubber, array $entries): void
    {
        $teamTie = $rubber->teamTie()->firstOrFail();
        $required = $rubber->modality === TeamTieModality::Doubles ? 2 : 1;

        $context->setTeamTieGameLineup($rubber, [
            'entry1_player_ids' => $this->memberIds($entries, (int) $teamTie->entry1_id, $required),
            'entry2_player_ids' => $this->memberIds($entries, (int) $teamTie->entry2_id, $required),
        ])->assertOk();
    }

    /**
     * @param  list<CompetitionEntry>  $entries
     * @return list<int>
     */
    private function memberIds(array $entries, int $entryId, int $count): array
    {
        $entry = collect($entries)->firstWhere('id', $entryId);

        return CompetitionEntryMember::query()
            ->where('competition_entry_id', $entry->id)
            ->orderBy('member_order')
            ->limit($count)
            ->pluck('player_id')
            ->map(fn ($id): int => (int) $id)
            ->all();
    }

    /**
     * @param  class-string<Group|Game>  $model
     * @return list<int>
     */
    private function ids(Competition $competition, string $model): array
    {
        return $model::query()
            ->where('competition_id', $competition->id)
            ->orderBy('id')
            ->pluck('id')
            ->map(fn ($id): int => (int) $id)
            ->all();
    }

    private function message(int $groups): string
    {
        $label = $groups === 1 ? 'grupo' : 'grupos';

        return "Con dos clasificados por grupo, la cantidad de grupos debe ser compatible con la llave eliminatoria (1, 2, 4, 8, 16...). Actualmente hay {$groups} {$label}.";
    }
}
