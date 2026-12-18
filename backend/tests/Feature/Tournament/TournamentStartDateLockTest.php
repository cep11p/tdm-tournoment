<?php

namespace Tests\Feature\Tournament;

use App\Actions\Tournament\UpdateTournamentAction;
use App\Enums\CompetitionFormat;
use App\Enums\CompetitionType;
use App\Enums\GameStatus;
use App\Models\RankingStanding;
use App\Models\RankingTransaction;
use App\Models\TeamTie;
use App\Models\Tournament;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Testing\TestResponse;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\RankingTestSetup;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

class TournamentStartDateLockTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    public function test_allows_start_date_change_before_sporting_activity(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createPendingSinglesGame();
        $tournament = $setup['competition']->tournament;

        $this->getJson($context->apiUrl("tournaments/{$tournament->id}"))
            ->assertOk()
            ->assertJsonPath('data.start_date_lock_reason', null);

        $this->patchTournament($context, $tournament, [
            'start_date' => '2026-06-02',
            'end_date' => '2026-06-04',
        ])->assertOk()
            ->assertJsonPath('data.start_date', '2026-06-02')
            ->assertJsonPath('data.end_date', '2026-06-04')
            ->assertJsonPath('data.start_date_lock_reason', null);

        $this->assertSame('2026-06-02', $tournament->fresh()->start_date->toDateString());
    }

    public function test_rejects_start_date_change_when_singles_game_is_in_progress(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createPendingSinglesGame(2);
        $context->recordSet($setup['game'], setNumber: 1, player1Score: 11, player2Score: 5)->assertOk();

        $this->assertSame(GameStatus::InProgress, $setup['game']->fresh()->status);
        $this->assertStartDateRejected(
            $context,
            $setup['competition']->tournament,
            TournamentLifecycleGuard::START_DATE_ACTIVITY_MESSAGE,
        );
    }

    public function test_rejects_start_date_change_when_doubles_game_is_finished(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createPendingDoublesGame();
        $context->finishGameByEntryViaApi($setup['game'], (int) $setup['entries'][0]->id)->assertOk();

        $this->assertSame(GameStatus::Finished, $setup['game']->fresh()->status);
        $this->assertStartDateRejected(
            $context,
            $setup['competition']->tournament,
            TournamentLifecycleGuard::START_DATE_ACTIVITY_MESSAGE,
        );
    }

    public function test_rejects_start_date_change_when_team_rubber_is_in_progress(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createTeamCompetition(4, format: CompetitionFormat::KnockoutDirect);
        $context->registerTeams($competition, 2, 4);
        $context->createBracket($competition)->assertCreated();

        TeamTie::query()->where('competition_id', $competition->id)->sole()
            ->teamTieGames()->orderBy('slot_order')->firstOrFail()
            ->game->update(['status' => GameStatus::InProgress]);

        $this->assertStartDateRejected(
            $context,
            $competition->tournament,
            TournamentLifecycleGuard::START_DATE_ACTIVITY_MESSAGE,
        );
    }

    public function test_finished_bye_does_not_lock_start_date(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $player = $context->createPlayers(1)[0];
        $context->registerPlayer($competition, $player);
        $bye = $context->persistByeGame($competition, $player);

        $this->assertTrue($bye->fresh()->is_bye);
        $this->assertSame(GameStatus::Finished, $bye->fresh()->status);

        $tournament = $competition->tournament;

        $this->patchTournament($context, $tournament, [
            'start_date' => '2026-07-01',
        ])->assertOk()
            ->assertJsonPath('data.start_date', '2026-07-01')
            ->assertJsonPath('data.start_date_lock_reason', null);
    }

    public function test_locks_start_date_when_any_competition_has_real_activity(): void
    {
        $context = $this->tournamentContext();
        $tournament = $context->createTournament([
            'name' => 'Torneo con varias competencias',
            'start_date' => '2026-06-01',
            'end_date' => '2026-06-20',
        ]);

        $idle = $context->createCompetition();
        $idle->update(['tournament_id' => $tournament->id]);

        $byeCompetition = $context->createDoublesCompetition();
        $byeCompetition->update(['tournament_id' => $tournament->id]);
        $byePlayers = $context->createPlayers(2);
        $byeEntry = $context->registerPair($byeCompetition, $byePlayers[0], $byePlayers[1]);
        $context->persistByeGameForEntry($byeCompetition, $byeEntry);

        $this->patchTournament($context, $tournament, [
            'start_date' => '2026-06-02',
        ])->assertOk()
            ->assertJsonPath('data.start_date', '2026-06-02');

        $active = $context->createPendingSinglesGame(2);
        $active['competition']->update(['tournament_id' => $tournament->id]);
        $context->recordSet($active['game'], setNumber: 1, player1Score: 11, player2Score: 4)->assertOk();

        $this->assertStartDateRejected(
            $context,
            $tournament->fresh(),
            TournamentLifecycleGuard::START_DATE_ACTIVITY_MESSAGE,
        );
        $this->assertSame('2026-06-02', $tournament->fresh()->start_date->toDateString());
    }

    public function test_closed_tournament_without_real_games_rejects_start_date_change(): void
    {
        $context = $this->tournamentContext();
        $tournament = $context->createTournament([
            'start_date' => '2026-08-01',
            'end_date' => '2026-08-03',
        ]);
        $competition = $context->createCompetition();
        $competition->update(['tournament_id' => $tournament->id]);

        $context->closeTournament($tournament)->assertOk();

        $this->assertStartDateRejected(
            $context,
            $tournament->fresh(),
            TournamentLifecycleGuard::START_DATE_CLOSED_MESSAGE,
        );

        $this->patchTournament($context, $tournament, [
            'name' => 'Cerrado sin partidos',
            'location' => 'Sede nueva',
            'start_date' => '2026-08-01',
            'end_date' => '2026-08-05',
        ])->assertOk()
            ->assertJsonPath('data.name', 'Cerrado sin partidos')
            ->assertJsonPath('data.location', 'Sede nueva')
            ->assertJsonPath('data.start_date', '2026-08-01')
            ->assertJsonPath('data.end_date', '2026-08-05')
            ->assertJsonPath('data.start_date_lock_reason', TournamentLifecycleGuard::START_DATE_CLOSED_MESSAGE);
    }

    public function test_resending_current_start_date_allows_other_fields_while_locked(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createPendingSinglesGame(2);
        $context->recordSet($setup['game'], setNumber: 1, player1Score: 11, player2Score: 3)->assertOk();

        $tournament = $setup['competition']->tournament->fresh();
        $start = $tournament->start_date->toDateString();
        $end = $tournament->start_date->copy()->addDays(2)->toDateString();

        $this->patchTournament($context, $tournament, [
            'name' => 'Nombre con fecha reenviada',
            'location' => 'Sede con fecha reenviada',
            'start_date' => $start,
            'end_date' => $end,
        ])->assertOk()
            ->assertJsonPath('data.name', 'Nombre con fecha reenviada')
            ->assertJsonPath('data.location', 'Sede con fecha reenviada')
            ->assertJsonPath('data.start_date', $start)
            ->assertJsonPath('data.end_date', $end)
            ->assertJsonPath('data.start_date_lock_reason', TournamentLifecycleGuard::START_DATE_ACTIVITY_MESSAGE);
    }

    public function test_rejected_start_date_change_preserves_ranking_through_closure(): void
    {
        $context = $this->tournamentContext();
        $ranking = RankingTestSetup::ranking(CompetitionType::Singles, [
            'starts_at' => '2026-01-01',
            'ends_at' => '2026-12-31',
        ]);
        RankingTestSetup::rule($ranking, ['position' => 1, 'points' => 100, 'priority' => 20]);
        RankingTestSetup::rule($ranking, ['position' => 2, 'points' => 70, 'priority' => 19]);

        $competition = $context->createKnockoutDirectCompetition();
        $competition->tournament->update(['start_date' => '2026-06-01']);
        $players = $context->createPlayers(2);
        $context->registerPlayers($competition, $players);
        $context->createBracket($competition)->assertCreated();
        $final = $competition->games()->where('round', 'Final')->firstOrFail();
        $context->finishGame($final, $players[0])->assertOk();

        $transactions = $this->rankingTransactionsSnapshot();
        $standings = $this->rankingStandingsSnapshot();
        $this->assertCount(2, $transactions);
        $this->assertSame([$ranking->id], array_values(array_unique(array_column($transactions, 'ranking_id'))));

        $this->assertStartDateRejected(
            $context,
            $competition->tournament->fresh(),
            TournamentLifecycleGuard::START_DATE_ACTIVITY_MESSAGE,
            '2025-06-01',
        );
        $this->assertSame($transactions, $this->rankingTransactionsSnapshot());
        $this->assertSame($standings, $this->rankingStandingsSnapshot());

        $context->closeTournament($competition->tournament)->assertOk();

        $this->assertSame('2026-06-01', $competition->tournament->fresh()->start_date->toDateString());
        $this->assertSame($transactions, $this->rankingTransactionsSnapshot());
        $this->assertSame($standings, $this->rankingStandingsSnapshot());
    }

    public function test_date_order_uses_persisted_values_on_partial_patch(): void
    {
        $context = $this->tournamentContext();
        $tournament = $context->createTournament([
            'start_date' => '2026-06-01',
            'end_date' => '2026-06-10',
        ]);

        $this->patchTournament($context, $tournament, [
            'start_date' => '2026-08-01',
            'end_date' => '2026-07-01',
        ])->assertUnprocessable()
            ->assertJsonPath('errors.end_date.0', UpdateTournamentAction::END_BEFORE_START_MESSAGE);

        $this->patchTournament($context, $tournament, [
            'end_date' => '2026-05-01',
        ])->assertUnprocessable()
            ->assertJsonPath('errors.end_date.0', UpdateTournamentAction::END_BEFORE_START_MESSAGE);

        $this->patchTournament($context, $tournament, [
            'start_date' => '2026-06-15',
        ])->assertUnprocessable()
            ->assertJsonPath('errors.end_date.0', UpdateTournamentAction::END_BEFORE_START_MESSAGE);

        $fresh = $tournament->fresh();
        $this->assertSame('2026-06-01', $fresh->start_date->toDateString());
        $this->assertSame('2026-06-10', $fresh->end_date->toDateString());

        $this->patchTournament($context, $tournament, [
            'start_date' => '2026-06-05',
        ])->assertOk()
            ->assertJsonPath('data.start_date', '2026-06-05')
            ->assertJsonPath('data.end_date', '2026-06-10');

        $this->patchTournament($context, $tournament, [
            'end_date' => '2026-06-12',
        ])->assertOk()
            ->assertJsonPath('data.end_date', '2026-06-12');

        $this->patchTournament($context, $tournament, [
            'start_date' => '2026-06-12',
            'end_date' => '2026-06-12',
        ])->assertOk()
            ->assertJsonPath('data.start_date', '2026-06-12')
            ->assertJsonPath('data.end_date', '2026-06-12');

        $this->patchTournament($context, $tournament, [
            'end_date' => null,
        ])->assertOk()
            ->assertJsonPath('data.end_date', null);
    }

    private function assertStartDateRejected(
        TournamentTestContext $context,
        Tournament $tournament,
        string $message,
        string $startDate = '2026-11-01',
    ): void {
        $original = $tournament->fresh()->start_date->toDateString();

        $this->patchTournament($context, $tournament, [
            'start_date' => $startDate,
        ])->assertUnprocessable()
            ->assertJsonValidationErrors(['start_date'])
            ->assertJsonPath('errors.start_date.0', $message);

        $this->assertSame($original, $tournament->fresh()->start_date->toDateString());
        $this->getJson($context->apiUrl("tournaments/{$tournament->id}"))
            ->assertOk()
            ->assertJsonPath('data.start_date_lock_reason', $message);
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    private function patchTournament(TournamentTestContext $context, Tournament $tournament, array $payload): TestResponse
    {
        return $this->patchJson($context->apiUrl("tournaments/{$tournament->id}"), $payload);
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function rankingTransactionsSnapshot(): array
    {
        return RankingTransaction::query()
            ->orderBy('ranking_id')
            ->orderBy('player_id')
            ->get(['ranking_id', 'player_id', 'category_id', 'position', 'points'])
            ->toArray();
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function rankingStandingsSnapshot(): array
    {
        return RankingStanding::query()
            ->orderBy('ranking_id')
            ->orderBy('player_id')
            ->get(['ranking_id', 'player_id', 'points_total', 'events_count'])
            ->toArray();
    }
}
