<?php

namespace Tests\Feature\Competition;

use App\Enums\CompetitionFormat;
use App\Enums\CompetitionType;
use App\Enums\GameStatus;
use App\Enums\TournamentStatus;
use App\Models\Category;
use App\Models\Competition;
use App\Models\RankingStanding;
use App\Models\RankingTransaction;
use App\Models\TeamTie;
use App\Models\Tournament;
use App\Support\Competition\CompetitionStructureGuard;
use Illuminate\Support\Carbon;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\RankingTestSetup;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

class CompetitionCategoryTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    public function test_creates_competition_with_category_id_and_syncs_legacy_category(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $tournament = $competition->tournament;
        $category = Category::query()->where('slug', 'segunda')->firstOrFail();

        $response = $context->createCompetitionViaApi($tournament->id, [
            'category_id' => $category->id,
        ]);

        $response
            ->assertCreated()
            ->assertJsonPath('data.category_id', $category->id)
            ->assertJsonPath('data.category', 'segunda')
            ->assertJsonPath('data.category_ref.slug', 'segunda');

        $this->assertDatabaseHas('competitions', [
            'category_id' => $category->id,
            'category' => 'segunda',
        ]);
    }

    public function test_accepts_legacy_category_string_on_create(): void
    {
        $context = $this->tournamentContext();
        $tournament = $context->createCompetition()->tournament;
        $cuartaId = Category::query()->where('slug', 'cuarta')->value('id');

        $response = $this->postJson(
            $context->apiUrl("tournaments/{$tournament->id}/competitions"),
            [
                'name' => 'Singles Cuarta',
                'category' => 'cuarta',
                'type' => 'singles',
                'format' => 'groups_knockout',
                'points_per_set' => 11,
            ],
            $this->keycloakAuthHeaders(['organizer']),
        );

        $response
            ->assertCreated()
            ->assertJsonPath('data.category_id', $cuartaId)
            ->assertJsonPath('data.category', 'cuarta');
    }

    public function test_leaves_category_id_null_for_unknown_legacy_category_string(): void
    {
        $context = $this->tournamentContext();
        $tournament = $context->createCompetition()->tournament;

        $response = $this->postJson(
            $context->apiUrl("tournaments/{$tournament->id}/competitions"),
            [
                'name' => 'Singles Custom',
                'category' => 'singles-custom-slug',
                'type' => 'singles',
                'format' => 'groups_knockout',
                'points_per_set' => 11,
            ],
            $this->keycloakAuthHeaders(['organizer']),
        );

        $response
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['category_id']);
    }

    public function test_unknown_legacy_category_on_direct_create_remains_without_category_id(): void
    {
        $tournament = Tournament::query()->create([
            'name' => 'Torneo Legacy',
            'location' => 'Club Test',
            'start_date' => Carbon::today()->toDateString(),
            'status' => TournamentStatus::Draft,
        ]);

        $competition = Competition::query()->create([
            'tournament_id' => $tournament->id,
            'name' => 'Singles Custom',
            'type' => CompetitionType::Singles,
            'category' => 'singles-custom-slug',
            'format' => CompetitionFormat::GroupsKnockout,
            'sets_to_win' => 3,
            'points_per_set' => 11,
            'group_stage_best_of' => 5,
            'knockout_stage_best_of' => 5,
            'semifinal_best_of' => 7,
            'final_best_of' => 7,
        ]);

        $this->assertNull($competition->fresh()->category_id);
    }

    public function test_updates_competition_category_via_legacy_string_mapping(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createPendingSinglesGame();

        $response = $context->updateCompetitionViaApi($setup['competition'], [
            'name' => 'Nombre actualizado',
            'category' => 'segunda',
        ]);

        $segundaId = Category::query()->where('slug', 'segunda')->value('id');

        $response
            ->assertOk()
            ->assertJsonPath('data.name', 'Nombre actualizado')
            ->assertJsonPath('data.category', 'segunda')
            ->assertJsonPath('data.category_id', $segundaId)
            ->assertJsonPath('data.is_structure_editable', true);
    }

    public function test_allows_category_change_before_games_start(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createPendingSinglesGame();
        $segundaId = Category::query()->where('slug', 'segunda')->value('id');

        $context->updateCompetitionViaApi($setup['competition'], ['category_id' => $segundaId])
            ->assertOk()
            ->assertJsonPath('data.category_id', $segundaId)
            ->assertJsonPath('data.category', 'segunda');
    }

    public function test_rejects_category_change_with_singles_game_in_progress(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createPendingSinglesGame();
        $context->recordSet($setup['game'], setNumber: 1, player1Score: 11, player2Score: 5)->assertOk();

        $this->assertCategoryChangeRejected($context, $setup['competition']);
    }

    public function test_rejects_category_change_via_legacy_string_with_finished_game(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createPendingSinglesGame();
        $context->finishGame($setup['game'], $setup['playerOne'])->assertOk();

        $context->updateCompetitionViaApi($setup['competition'], ['category' => 'segunda'])
            ->assertUnprocessable()
            ->assertJsonPath('errors.category_id.0', CompetitionStructureGuard::LOCK_MESSAGE);

        $this->assertSame('primera', $setup['competition']->fresh()->category);
    }

    public function test_rejects_category_change_with_doubles_game_finished(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createPendingDoublesGame();
        $context->finishGameByEntryViaApi($setup['game'], (int) $setup['entries'][0]->id)->assertOk();

        $this->assertCategoryChangeRejected($context, $setup['competition']);
    }

    public function test_rejects_category_change_with_team_rubber_started(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createTeamCompetition(4, format: CompetitionFormat::KnockoutDirect);
        $context->registerTeams($competition, 2, 4);
        $context->createBracket($competition)->assertCreated();

        TeamTie::query()->where('competition_id', $competition->id)->sole()
            ->teamTieGames()->orderBy('slot_order')->firstOrFail()
            ->game->update(['status' => GameStatus::InProgress]);

        $this->assertCategoryChangeRejected($context, $competition);
    }

    public function test_current_category_allows_editing_name_when_structure_is_locked(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createPendingDoublesGame();
        $context->finishGameByEntryViaApi($setup['game'], (int) $setup['entries'][0]->id)->assertOk();
        $categoryId = $setup['competition']->category_id;

        $context->updateCompetitionViaApi($setup['competition'], [
            'name' => 'Dobles renombrado',
            'category_id' => $categoryId,
            'category' => 'primera',
        ])
            ->assertOk()
            ->assertJsonPath('data.name', 'Dobles renombrado')
            ->assertJsonPath('data.category_id', $categoryId);
    }

    public function test_finished_competition_keeps_ranking_points_after_rejected_category_change_and_closure(): void
    {
        $context = $this->tournamentContext();
        $this->withHeaders($this->authHeaders(['organizer']));

        $primera = Category::query()->where('slug', 'primera')->firstOrFail();
        $segunda = Category::query()->where('slug', 'segunda')->firstOrFail();
        $primeraRanking = RankingTestSetup::ranking(CompetitionType::Singles, ['category_id' => $primera->id]);
        $segundaRanking = RankingTestSetup::ranking(CompetitionType::Singles, ['category_id' => $segunda->id]);

        foreach ([$primeraRanking, $segundaRanking] as $ranking) {
            RankingTestSetup::rule($ranking, ['position' => 1, 'points' => 100, 'priority' => 20]);
            RankingTestSetup::rule($ranking, ['position' => 2, 'points' => 70, 'priority' => 19]);
        }

        $competition = $context->createKnockoutDirectCompetition();
        $players = $context->createPlayers(2);
        $context->registerPlayers($competition, $players);
        $context->createBracket($competition)->assertCreated();
        $final = $competition->games()->where('round', 'Final')->firstOrFail();
        $context->finishGame($final, $players[0])->assertOk();

        $transactions = $this->rankingTransactionsSnapshot();
        $standings = $this->rankingStandingsSnapshot();
        $this->assertCount(2, $transactions);
        $this->assertSame([$primeraRanking->id], array_values(array_unique(array_column($transactions, 'ranking_id'))));

        $this->assertCategoryChangeRejected($context, $competition);
        $this->assertSame($transactions, $this->rankingTransactionsSnapshot());
        $this->assertSame($standings, $this->rankingStandingsSnapshot());

        $context->closeTournament($competition->tournament)->assertOk();

        $this->assertSame($primera->id, $competition->fresh()->category_id);
        $this->assertSame($transactions, $this->rankingTransactionsSnapshot());
        $this->assertSame($standings, $this->rankingStandingsSnapshot());
        $this->assertSame(0, RankingTransaction::query()->where('ranking_id', $segundaRanking->id)->count());
    }

    private function assertCategoryChangeRejected(TournamentTestContext $context, Competition $competition): void
    {
        $originalCategoryId = $competition->fresh()->category_id;
        $segundaId = Category::query()->where('slug', 'segunda')->value('id');

        $context->updateCompetitionViaApi($competition, ['category_id' => $segundaId])
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['category_id'])
            ->assertJsonPath('errors.category_id.0', CompetitionStructureGuard::LOCK_MESSAGE);

        $this->assertSame($originalCategoryId, $competition->fresh()->category_id);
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
