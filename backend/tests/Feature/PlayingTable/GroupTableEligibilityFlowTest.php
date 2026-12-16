<?php

namespace Tests\Feature\PlayingTable;

use App\Enums\GameStatus;
use App\Enums\GroupPlayerStatus;
use App\Enums\GroupTableIneligibilityReason;
use App\Models\Competition;
use App\Models\CompetitionEntryMember;
use App\Models\Game;
use App\Models\Group;
use App\Models\Player;
use App\Support\Group\GroupTableEligibility;
use App\Support\Group\GroupTableEligibilityResult;
use Illuminate\Testing\TestResponse;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\GroupPlayingTableTestSetup;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

/**
 * Elegibilidad de mesa (TABLES-3, etapa 2) frente a los flujos reales de la API:
 * acreditación individual y masiva, bajas y carga de sets.
 */
class GroupTableEligibilityFlowTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;
    use GroupPlayingTableTestSetup;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    public function test_individual_check_in_and_undo_toggle_eligibility(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroupWithFixture($context);

        $this->assertSame([GroupTableIneligibilityReason::PendingCheckIn], $this->evaluate($group)->reasons);

        foreach ($players as $player) {
            $this->checkIn($context, $competition, $player)->assertOk();
        }

        $this->assertTrue($this->evaluate($group)->eligible);

        $this->undoCheckIn($context, $competition, $players[0])->assertOk();

        $result = $this->evaluate($group);
        $this->assertFalse($result->eligible);
        $this->assertSame([$players[0]->id], $result->missingCheckIns[0]['player_ids']);
    }

    public function test_bulk_check_in_and_clear_match_individual_check_ins(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group] = $this->singlesGroupWithFixture($context);

        $this->bulk($context, $competition, 'mark_all_present')->assertOk();
        $this->assertTrue($this->evaluate($group)->eligible);

        $this->bulk($context, $competition, 'clear_all')->assertOk();
        $result = $this->evaluate($group);
        $this->assertFalse($result->eligible);
        $this->assertCount(3, $result->missingCheckIns);
    }

    public function test_doubles_requires_both_members_checked_in(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createDoublesCompetition();
        $players = $context->createPlayers(4);
        $entries = $context->registerPairs($competition, array_chunk($players, 2));
        $group = $context->createGroupWithEntries($competition, $entries);
        $context->generateRoundRobin($group)->assertCreated();

        foreach ([$players[0], $players[2], $players[3]] as $player) {
            $this->checkIn($context, $competition, $player)->assertOk();
        }

        $result = $this->evaluate($group);
        $this->assertFalse($result->eligible);
        $this->assertSame([GroupTableIneligibilityReason::PendingCheckIn], $result->reasons);
        $this->assertSame([[
            'competition_entry_id' => $entries[0]->id,
            'display_name' => 'Jugador1 Test / Jugador2 Test',
            'player_ids' => [$players[1]->id],
        ]], $result->missingCheckIns);

        $exception = $this->evaluate($group, checkInException: true);
        $this->assertFalse($exception->eligible);
        $this->assertSame([GroupTableIneligibilityReason::NoDisputableGames], $exception->reasons);

        $this->checkIn($context, $competition, $players[1])->assertOk();
        $this->assertTrue($this->evaluate($group)->eligible);
    }

    public function test_withdrawn_participant_without_check_in_does_not_block(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroupWithFixture($context, 4);

        foreach (array_slice($players, 0, 3) as $player) {
            $this->checkIn($context, $competition, $player)->assertOk();
        }

        $this->assertFalse($this->evaluate($group)->eligible);

        $this->withdraw($context, $group, $players[3]);

        $result = $this->evaluate($group);
        $this->assertTrue($result->eligible);
        $this->assertSame([], $result->missingCheckIns);
        $this->assertCount(3, $result->openGameIds);
    }

    public function test_withdrawals_that_close_the_last_open_games_finish_the_group(): void
    {
        $context = $this->tournamentContext();
        ['group' => $group, 'players' => $players] = $this->singlesGroupWithFixture($context, 2);

        $this->withdraw($context, $group, $players[1]);

        $result = $this->evaluate($group);
        $this->assertTrue($result->finished);
        $this->assertFalse($result->eligible);
        $this->assertSame([], $result->reasons);
    }

    public function test_in_progress_game_keeps_the_group_eligible_and_last_result_finishes_it(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'games' => $games] = $this->singlesGroupWithFixture($context, 2, setsToWin: 2);
        $this->bulk($context, $competition, 'mark_all_present')->assertOk();
        $game = $games->first();

        $context->recordSet($game, 1, 11, 5)->assertSuccessful();
        $this->assertSame(GameStatus::InProgress, $game->fresh()->status);

        $result = $this->evaluate($group);
        $this->assertTrue($result->eligible);
        $this->assertSame([$game->id], $result->openGameIds);

        $context->recordSet($game, 2, 11, 5)->assertSuccessful();

        $result = $this->evaluate($group);
        $this->assertTrue($result->finished);
        $this->assertFalse($result->eligible);
    }

    public function test_check_in_after_the_group_finished_keeps_it_finished(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players, 'games' => $games] = $this->singlesGroupWithFixture($context, 2);

        $context->finishGameByEntryViaApi($games->first(), $context->entryIdFor($competition, $players[0]))->assertSuccessful();
        $this->bulk($context, $competition, 'mark_all_present')->assertOk();

        $result = $this->evaluate($group);
        $this->assertTrue($result->finished);
        $this->assertFalse($result->eligible);
        $this->assertSame(1, Game::query()->where('group_id', $group->id)->count());
    }

    public function test_exception_allows_only_games_between_checked_in_participants(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroupWithFixture($context, 3);
        $this->checkIn($context, $competition, $players[0])->assertOk();
        $this->checkIn($context, $competition, $players[1])->assertOk();

        $result = $this->evaluate($group, checkInException: true);

        $expected = $context->findGameBetweenEntries(
            Game::query()->where('group_id', $group->id)->get(),
            $context->entryIdFor($competition, $players[0]),
            $context->entryIdFor($competition, $players[1]),
        );

        $this->assertTrue($result->eligible);
        $this->assertSame([(int) $expected->id], $result->disputableGameIds);
        $this->assertSame(0, CompetitionEntryMember::query()
            ->where('player_id', $players[2]->id)
            ->whereNotNull('checked_in_at')
            ->count());
    }

    private function evaluate(Group $group, bool $checkInException = false): GroupTableEligibilityResult
    {
        return GroupTableEligibility::evaluate($group->fresh(), $checkInException);
    }

    private function memberFor(Competition $competition, Player $player): CompetitionEntryMember
    {
        return CompetitionEntryMember::query()
            ->where('competition_id', $competition->id)
            ->where('player_id', $player->id)
            ->firstOrFail();
    }

    private function checkIn(TournamentTestContext $context, Competition $competition, Player $player): TestResponse
    {
        $member = $this->memberFor($competition, $player);

        return $this->postJson($context->apiUrl("competitions/{$competition->id}/check-in/members/{$member->id}"));
    }

    private function undoCheckIn(TournamentTestContext $context, Competition $competition, Player $player): TestResponse
    {
        $member = $this->memberFor($competition, $player);

        return $this->deleteJson($context->apiUrl("competitions/{$competition->id}/check-in/members/{$member->id}"));
    }

    private function bulk(TournamentTestContext $context, Competition $competition, string $action): TestResponse
    {
        return $this->postJson($context->apiUrl("competitions/{$competition->id}/check-in/bulk"), [
            'action' => $action,
        ]);
    }

    private function withdraw(TournamentTestContext $context, Group $group, Player $player): void
    {
        $this->postJson($context->apiUrl("groups/{$group->id}/player-status"), [
            'player_id' => $player->id,
            'status' => GroupPlayerStatus::Withdrawn->value,
        ])->assertCreated();
    }
}
