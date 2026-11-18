<?php

namespace Tests\Unit\Group;

use App\Enums\GameStatus;
use App\Enums\GroupPlayerStatus;
use App\Enums\GroupTableIneligibilityReason;
use App\Enums\TournamentStatus;
use App\Models\Bracket;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\CompetitionEntryMember;
use App\Models\Game;
use App\Models\Group;
use App\Models\GroupEntry;
use App\Models\Player;
use App\Support\Group\GroupTableEligibility;
use App\Support\Group\GroupTableEligibilityResult;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

class GroupTableEligibilityTest extends TestCase
{
    public function test_singles_group_with_everyone_checked_in_is_eligible(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group] = $this->singlesGroup($context, 3);
        $this->checkInAll($competition);

        $result = $this->evaluate($group);

        $this->assertTrue($result->supported);
        $this->assertTrue($result->allocationOpen);
        $this->assertFalse($result->finished);
        $this->assertTrue($result->eligible);
        $this->assertSame([], $result->reasons);
        $this->assertSame($this->gameIds($group), $result->openGameIds);
        $this->assertSame($this->gameIds($group), $result->disputableGameIds);
        $this->assertSame([], $result->missingCheckIns);
        $this->assertFalse($result->checkInException);
    }

    public function test_singles_group_with_a_pending_check_in_is_not_eligible(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context, 3);
        $this->checkInPlayers($competition, [$players[0], $players[1]]);

        $result = $this->evaluate($group);

        $this->assertFalse($result->eligible);
        $this->assertSame([GroupTableIneligibilityReason::PendingCheckIn], $result->reasons);
        $this->assertSame([[
            'competition_entry_id' => $context->entryIdFor($competition, $players[2]),
            'display_name' => 'Jugador3 Test',
            'player_ids' => [$players[2]->id],
        ]], $result->missingCheckIns);
        $this->assertCount(1, $result->disputableGameIds);
    }

    public function test_doubles_pair_with_one_member_checked_in_blocks_normal_eligibility(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players, 'entries' => $entries] = $this->doublesGroup($context, 3);
        $this->checkInAll($competition);
        $this->uncheck($competition, $players[1]);

        $result = $this->evaluate($group);

        $this->assertFalse($result->eligible);
        $this->assertSame([GroupTableIneligibilityReason::PendingCheckIn], $result->reasons);
        $this->assertSame([[
            'competition_entry_id' => $entries[0]->id,
            'display_name' => 'Jugador1 Test / Jugador2 Test',
            'player_ids' => [$players[1]->id],
        ]], $result->missingCheckIns);
    }

    public function test_doubles_pair_without_its_second_member_is_not_fully_checked_in(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players, 'entries' => $entries] = $this->doublesGroup($context, 2);
        $this->checkInAll($competition);
        CompetitionEntryMember::query()
            ->where('competition_entry_id', $entries[0]->id)
            ->where('player_id', $players[1]->id)
            ->delete();

        $result = $this->evaluate($group);

        $this->assertFalse($result->eligible);
        $this->assertSame([GroupTableIneligibilityReason::PendingCheckIn], $result->reasons);
        $this->assertSame($entries[0]->id, $result->missingCheckIns[0]['competition_entry_id']);
        $this->assertSame([], $result->missingCheckIns[0]['player_ids']);
        $this->assertSame([], $result->disputableGameIds);
    }

    public function test_doubles_group_with_both_members_checked_in_is_eligible(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group] = $this->doublesGroup($context, 3);
        $this->checkInAll($competition);

        $result = $this->evaluate($group);

        $this->assertTrue($result->eligible);
        $this->assertSame($this->gameIds($group), $result->disputableGameIds);
    }

    public function test_inactive_participants_do_not_block_check_in(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context, 4);
        $this->checkInPlayers($competition, [$players[0], $players[1], $players[2]]);
        $this->deactivate($context, $group, $players[3]);

        $result = $this->evaluate($group);

        $this->assertTrue($result->eligible);
        $this->assertSame([], $result->missingCheckIns);
        $this->assertCount(3, $result->openGameIds);
    }

    public function test_bye_games_are_neither_open_nor_disputable(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context, 2);
        $this->checkInAll($competition);
        $bye = $context->persistByeGame($competition, $players[0], [
            'group_id' => $group->id,
            'status' => GameStatus::Pending,
        ]);

        $result = $this->evaluate($group);

        $this->assertNotContains($bye->id, $result->openGameIds);
        $this->assertNotContains($bye->id, $result->disputableGameIds);
        $this->assertCount(1, $result->openGameIds);

        $this->finishRealGames($group);
        $result = $this->evaluate($group);

        $this->assertTrue($result->finished);
        $this->assertFalse($result->eligible);
    }

    public function test_in_progress_game_without_table_counts_as_open(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group] = $this->singlesGroup($context, 2);
        $this->checkInAll($competition);
        $game = Game::query()->where('group_id', $group->id)->firstOrFail();
        $game->update(['status' => GameStatus::InProgress]);

        $result = $this->evaluate($group);

        $this->assertFalse($result->finished);
        $this->assertTrue($result->eligible);
        $this->assertSame([$game->id], $result->openGameIds);
        $this->assertSame([$game->id], $result->disputableGameIds);
    }

    public function test_check_in_exception_with_disputable_games_is_eligible(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context, 3);
        $this->checkInPlayers($competition, [$players[0], $players[1]]);

        $result = $this->evaluate($group, checkInException: true);

        $expected = $this->gameIdBetween($context, $competition, $group, $players[0], $players[1]);

        $this->assertTrue($result->checkInException);
        $this->assertTrue($result->eligible);
        $this->assertSame([], $result->reasons);
        $this->assertSame([$expected], $result->disputableGameIds);
        $this->assertCount(3, $result->openGameIds);
        $this->assertCount(1, $result->missingCheckIns);
    }

    public function test_check_in_exception_does_not_change_check_ins(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group] = $this->singlesGroup($context, 2);

        $this->evaluate($group, checkInException: true);

        $this->assertSame(0, CompetitionEntryMember::query()
            ->where('competition_id', $competition->id)
            ->whereNotNull('checked_in_at')
            ->count());
    }

    public function test_check_in_exception_without_disputable_games_is_not_eligible(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context, 3);
        $this->checkInPlayers($competition, [$players[0]]);

        $result = $this->evaluate($group, checkInException: true);

        $this->assertFalse($result->eligible);
        $this->assertSame([GroupTableIneligibilityReason::NoDisputableGames], $result->reasons);
        $this->assertSame([], $result->disputableGameIds);
        $this->assertCount(3, $result->openGameIds);
    }

    public function test_disputable_games_ignore_finished_games(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context, 3);
        $this->checkInPlayers($competition, [$players[0], $players[1]]);
        $onlyDisputable = $this->gameIdBetween($context, $competition, $group, $players[0], $players[1]);
        Game::query()->whereKey($onlyDisputable)->update(['status' => GameStatus::Finished]);

        $result = $this->evaluate($group, checkInException: true);

        $this->assertFalse($result->eligible);
        $this->assertSame([GroupTableIneligibilityReason::NoDisputableGames], $result->reasons);
    }

    public function test_check_in_exception_is_irrelevant_when_everyone_is_checked_in(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group] = $this->singlesGroup($context, 3);
        $this->checkInAll($competition);

        $result = $this->evaluate($group, checkInException: true);

        $this->assertTrue($result->eligible);
        $this->assertSame([], $result->reasons);
        $this->assertSame($this->gameIds($group), $result->disputableGameIds);
    }

    public function test_group_without_open_games_is_finished_and_not_eligible(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group] = $this->singlesGroup($context, 3);
        $this->finishRealGames($group);

        foreach ([false, true] as $exception) {
            $result = $this->evaluate($group, $exception);

            $this->assertTrue($result->finished);
            $this->assertFalse($result->eligible);
            $this->assertFalse($result->hasOpenGames());
            $this->assertSame([], $result->reasons);
            $this->assertSame([], $result->disputableGameIds);
        }

        $this->checkInAll($competition);
        $this->assertTrue($this->evaluate($group)->finished);
    }

    public function test_group_without_games_reports_fixture_missing(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(3);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players);
        $this->checkInAll($competition);

        $result = $this->evaluate($group);

        $this->assertFalse($result->finished);
        $this->assertFalse($result->eligible);
        $this->assertSame([GroupTableIneligibilityReason::FixtureMissing], $result->reasons);
    }

    public function test_group_with_a_missing_pair_reports_fixture_incomplete(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group] = $this->singlesGroup($context, 3);
        $this->checkInAll($competition);
        Game::query()->where('group_id', $group->id)->orderBy('id')->firstOrFail()->delete();

        $result = $this->evaluate($group);

        $this->assertFalse($result->eligible);
        $this->assertSame([GroupTableIneligibilityReason::FixtureIncomplete], $result->reasons);
        $this->assertCount(2, $result->openGameIds);
    }

    public function test_group_with_less_than_two_active_reports_not_enough_active(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context, 2);
        $this->checkInAll($competition);
        GroupEntry::query()
            ->where('group_id', $group->id)
            ->where('competition_entry_id', $context->entryIdFor($competition, $players[1]))
            ->update(['status' => GroupPlayerStatus::Withdrawn]);

        $result = $this->evaluate($group);

        $this->assertFalse($result->eligible);
        $this->assertSame([GroupTableIneligibilityReason::NotEnoughActive], $result->reasons);
        $this->assertSame([], $result->disputableGameIds);
    }

    public function test_reasons_accumulate_in_a_stable_order(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        [$player] = $context->createPlayers(1);
        $context->registerPlayer($competition, $player);
        $group = $context->createGroupWithPlayers($competition, [$player]);

        $result = $this->evaluate($group);

        $this->assertSame([
            GroupTableIneligibilityReason::FixtureMissing,
            GroupTableIneligibilityReason::NotEnoughActive,
            GroupTableIneligibilityReason::PendingCheckIn,
        ], $result->reasons);
        $this->assertSame([
            ['code' => 'fixture_missing', 'message' => 'El grupo no tiene partidos generados.'],
            ['code' => 'not_enough_active', 'message' => 'El grupo necesita al menos dos participantes activos.'],
            ['code' => 'pending_check_in', 'message' => 'Faltan participantes por acreditar.'],
        ], $result->reasonsPayload());
    }

    public function test_finished_tournament_closes_allocation(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group] = $this->singlesGroup($context, 2);
        $this->checkInAll($competition);
        $competition->tournament->update(['status' => TournamentStatus::Finished]);

        $result = $this->evaluate($group);

        $this->assertFalse($result->allocationOpen);
        $this->assertFalse($result->eligible);
        $this->assertSame([], $result->reasons);
    }

    public function test_generated_bracket_closes_allocation(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group] = $this->singlesGroup($context, 2);
        $this->checkInAll($competition);
        Bracket::query()->create([
            'competition_id' => $competition->id,
            'name' => 'Llave test',
            'qualifiers_per_group' => 0,
            'bracket_size' => 2,
            'byes_count' => 0,
        ]);

        $result = $this->evaluate($group);

        $this->assertFalse($result->allocationOpen);
        $this->assertFalse($result->eligible);
    }

    public function test_team_groups_are_not_supported(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createTeamCompetition();
        $entries = $context->registerTeams($competition, 2, 4);
        $group = $context->createGroupWithEntries($competition, $entries);

        $this->assertFalse(GroupTableEligibility::isSupported($group));
        $this->assertFalse($this->evaluate($group)->eligible);
    }

    public function test_evaluation_does_not_write(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group] = $this->singlesGroup($context, 3);
        $this->checkInAll($competition);
        $before = $group->fresh()->toArray();

        $this->evaluate($group, checkInException: true);

        $this->assertSame($before, $group->fresh()->toArray());
    }

    public function test_open_game_players_include_both_doubles_members_and_exclude_finished_games(): void
    {
        $context = $this->tournamentContext();
        ['group' => $group, 'players' => $players, 'entries' => $entries] = $this->doublesGroup($context, 3);
        $finished = $context->findGameBetweenEntries(Game::query()->where('group_id', $group->id)->get(), $entries[1]->id, $entries[2]->id);
        $finished->update(['status' => GameStatus::Finished]);

        $result = $this->evaluate($group);

        $this->assertSame(
            array_map(static fn (Player $player): int => $player->id, $players),
            $result->openGamePlayerIds,
        );

        $context->findGameBetweenEntries(Game::query()->where('group_id', $group->id)->get(), $entries[0]->id, $entries[1]->id)
            ->update(['status' => GameStatus::Finished]);

        $this->assertSame(
            [$players[0]->id, $players[1]->id, $players[4]->id, $players[5]->id],
            $this->evaluate($group)->openGamePlayerIds,
        );
    }

    public function test_finished_group_has_no_open_game_players(): void
    {
        $context = $this->tournamentContext();
        ['group' => $group] = $this->singlesGroup($context, 3);
        $this->finishRealGames($group);

        $this->assertSame([], $this->evaluate($group)->openGamePlayerIds);
    }

    private function evaluate(Group $group, bool $checkInException = false): GroupTableEligibilityResult
    {
        return GroupTableEligibility::evaluate($group->fresh(), $checkInException);
    }

    /**
     * @return array{competition: Competition, group: Group, players: array<int, Player>}
     */
    private function singlesGroup(TournamentTestContext $context, int $playerCount): array
    {
        $competition = $context->createCompetition();
        $players = $context->createPlayers($playerCount);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players);
        $context->generateRoundRobin($group)->assertCreated();

        return ['competition' => $competition, 'group' => $group, 'players' => $players];
    }

    /**
     * @return array{competition: Competition, group: Group, players: array<int, Player>, entries: array<int, CompetitionEntry>}
     */
    private function doublesGroup(TournamentTestContext $context, int $pairCount): array
    {
        $competition = $context->createDoublesCompetition();
        $players = $context->createPlayers($pairCount * 2);
        $entries = $context->registerPairs($competition, array_chunk($players, 2));
        $group = $context->createGroupWithEntries($competition, $entries);
        $context->generateRoundRobin($group)->assertCreated();

        return ['competition' => $competition, 'group' => $group, 'players' => $players, 'entries' => $entries];
    }

    private function checkInAll(Competition $competition): void
    {
        CompetitionEntryMember::query()
            ->where('competition_id', $competition->id)
            ->update(['checked_in_at' => now()]);
    }

    /**
     * @param  array<int, Player>  $players
     */
    private function checkInPlayers(Competition $competition, array $players): void
    {
        CompetitionEntryMember::query()
            ->where('competition_id', $competition->id)
            ->whereIn('player_id', array_map(static fn (Player $player): int => $player->id, $players))
            ->update(['checked_in_at' => now()]);
    }

    private function uncheck(Competition $competition, Player $player): void
    {
        CompetitionEntryMember::query()
            ->where('competition_id', $competition->id)
            ->where('player_id', $player->id)
            ->update(['checked_in_at' => null]);
    }

    /**
     * Baja vía API: cierra los partidos abiertos del participante.
     */
    private function deactivate(TournamentTestContext $context, Group $group, Player $player): void
    {
        $this->postJson($context->apiUrl("groups/{$group->id}/player-status"), [
            'player_id' => $player->id,
            'status' => GroupPlayerStatus::Withdrawn->value,
        ], $this->authHeaders(['organizer']))->assertCreated();
    }

    private function finishRealGames(Group $group): void
    {
        Game::query()
            ->where('group_id', $group->id)
            ->where('is_bye', false)
            ->update(['status' => GameStatus::Finished, 'finished_at' => now()]);
    }

    /**
     * @return list<int>
     */
    private function gameIds(Group $group): array
    {
        return Game::query()
            ->where('group_id', $group->id)
            ->orderBy('id')
            ->pluck('id')
            ->map(static fn (mixed $id): int => (int) $id)
            ->all();
    }

    private function gameIdBetween(TournamentTestContext $context, Competition $competition, Group $group, Player $one, Player $two): int
    {
        return (int) $context->findGameBetweenEntries(
            Game::query()->where('group_id', $group->id)->get(),
            $context->entryIdFor($competition, $one),
            $context->entryIdFor($competition, $two),
        )->id;
    }
}
