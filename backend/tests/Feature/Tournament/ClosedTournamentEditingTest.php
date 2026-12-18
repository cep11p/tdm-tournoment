<?php

namespace Tests\Feature\Tournament;

use App\Enums\TournamentStatus;
use App\Models\CompetitionFinalStanding;
use App\Models\RankingTransaction;
use App\Support\Tournament\TournamentLifecycleGuard;
use Database\Seeders\RankingSeeder;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\TestCase;

class ClosedTournamentEditingTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    public function test_closed_tournament_allows_descriptive_fields_and_keeps_status_and_closed_at(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();
        $context->completeCompetitionThroughFinal($setup['competition']);

        $tournament = $setup['competition']->tournament;
        $context->closeTournament($tournament)->assertOk();

        $closed = $tournament->fresh();
        $closedAt = $closed->closed_at;
        $originalStart = $closed->start_date->toDateString();
        $endDate = $closed->start_date->copy()->addDay()->toDateString();

        $this->patchJson($context->apiUrl("tournaments/{$tournament->id}"), [
            'name' => 'Torneo cerrado editado',
            'location' => 'Sede cerrada',
            'start_date' => $originalStart,
            'end_date' => $endDate,
        ])->assertOk()
            ->assertJsonPath('data.name', 'Torneo cerrado editado')
            ->assertJsonPath('data.location', 'Sede cerrada')
            ->assertJsonPath('data.start_date', $originalStart)
            ->assertJsonPath('data.end_date', $endDate)
            ->assertJsonPath('data.start_date_lock_reason', TournamentLifecycleGuard::START_DATE_CLOSED_MESSAGE)
            ->assertJsonPath('data.status', TournamentStatus::Finished->value);

        $this->patchJson($context->apiUrl("tournaments/{$tournament->id}"), [
            'start_date' => '2026-01-15',
        ])->assertUnprocessable()
            ->assertJsonPath('errors.start_date.0', TournamentLifecycleGuard::START_DATE_CLOSED_MESSAGE);

        $fresh = $tournament->fresh();

        $this->assertSame(TournamentStatus::Finished, $fresh->status);
        $this->assertTrue($fresh->closed_at->equalTo($closedAt));
        $this->assertSame('Torneo cerrado editado', $fresh->name);
        $this->assertSame('Sede cerrada', $fresh->location);
        $this->assertSame($originalStart, $fresh->start_date->toDateString());
    }

    public function test_closed_tournament_rejects_status_changes_and_does_not_reopen(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();
        $context->completeCompetitionThroughFinal($setup['competition']);

        $tournament = $setup['competition']->tournament;
        $context->closeTournament($tournament)->assertOk();
        $closedAt = $tournament->fresh()->closed_at;

        $this->patchJson($context->apiUrl("tournaments/{$tournament->id}"), [
            'status' => TournamentStatus::InProgress->value,
        ])->assertUnprocessable()
            ->assertJsonValidationErrors(['status']);

        $this->patchJson($context->apiUrl("tournaments/{$tournament->id}"), [
            'status' => TournamentStatus::Finished->value,
        ])->assertUnprocessable()
            ->assertJsonValidationErrors(['status']);

        $this->patchJson($context->apiUrl("tournaments/{$tournament->id}"), [
            'status' => TournamentStatus::Draft->value,
            'name' => 'No debería reabrirse',
        ])->assertUnprocessable()
            ->assertJsonValidationErrors(['status']);

        $fresh = $tournament->fresh();

        $this->assertSame(TournamentStatus::Finished, $fresh->status);
        $this->assertTrue($fresh->closed_at->equalTo($closedAt));
        $this->assertNotSame('No debería reabrirse', $fresh->name);
    }

    public function test_closed_tournament_descriptive_update_preserves_results_and_rankings(): void
    {
        $this->seed(RankingSeeder::class);

        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();
        $context->completeCompetitionThroughFinal($setup['competition']);

        $tournament = $setup['competition']->tournament;
        $closeResponse = $context->closeTournament($tournament)->assertOk();

        $competition = $setup['competition']->fresh();
        $standingsBefore = CompetitionFinalStanding::query()
            ->where('competition_id', $competition->id)
            ->orderBy('id')
            ->get(['competition_entry_id', 'position', 'position_range_end', 'source', 'display_name_snapshot'])
            ->toArray();
        $rankingsBefore = RankingTransaction::query()
            ->where('competition_id', $competition->id)
            ->orderBy('id')
            ->get(['ranking_id', 'player_id', 'position', 'points', 'category_id', 'competition_name_snapshot'])
            ->toArray();
        $resultsBefore = $closeResponse->json('data.results_summary');

        $this->assertNotEmpty($standingsBefore);
        $this->assertNotEmpty($rankingsBefore);

        $response = $this->patchJson($context->apiUrl("tournaments/{$tournament->id}"), [
            'name' => 'Torneo con resultados intactos',
            'location' => 'Sede intacta',
        ])->assertOk();

        $this->assertSame($resultsBefore, $response->json('data.results_summary'));
        $this->assertSame(
            $standingsBefore,
            CompetitionFinalStanding::query()
                ->where('competition_id', $competition->id)
                ->orderBy('id')
                ->get(['competition_entry_id', 'position', 'position_range_end', 'source', 'display_name_snapshot'])
                ->toArray(),
        );
        $this->assertSame(
            $rankingsBefore,
            RankingTransaction::query()
                ->where('competition_id', $competition->id)
                ->orderBy('id')
                ->get(['ranking_id', 'player_id', 'position', 'points', 'category_id', 'competition_name_snapshot'])
                ->toArray(),
        );
    }

    public function test_closed_tournament_rejects_competition_descriptive_and_structural_updates(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();
        $context->completeCompetitionThroughFinal($setup['competition']);
        $context->closeTournament($setup['competition']->tournament)->assertOk();

        $competition = $setup['competition']->fresh();
        $originalName = $competition->name;
        $originalPoints = $competition->points_per_set;

        $this->getJson($context->apiUrl("competitions/{$competition->id}"))
            ->assertOk()
            ->assertJsonPath('data.tournament_status', TournamentStatus::Finished->value);

        $context->updateCompetitionViaApi($competition, [
            'name' => 'Nombre prohibido',
        ])->assertUnprocessable()
            ->assertJsonValidationErrors(['tournament'])
            ->assertJsonPath('errors.tournament.0', TournamentLifecycleGuard::LOCK_MESSAGE);

        $context->updateCompetitionViaApi($competition, [
            'points_per_set' => 21,
        ])->assertUnprocessable();

        $fresh = $competition->fresh();

        $this->assertSame($originalName, $fresh->name);
        $this->assertSame($originalPoints, $fresh->points_per_set);
    }

    public function test_open_tournament_keeps_current_edit_behavior(): void
    {
        $context = $this->tournamentContext();
        $tournament = $context->createTournament([
            'name' => 'Torneo abierto',
            'location' => 'Sede abierta',
            'status' => TournamentStatus::Draft,
        ]);
        $competition = $context->createCompetition();
        $competition->update(['tournament_id' => $tournament->id]);

        $this->patchJson($context->apiUrl("tournaments/{$tournament->id}"), [
            'name' => 'Torneo abierto editado',
            'location' => 'Sede abierta editada',
            'start_date' => '2026-10-01',
            'end_date' => '2026-10-02',
            'status' => TournamentStatus::InProgress->value,
        ])->assertOk()
            ->assertJsonPath('data.name', 'Torneo abierto editado')
            ->assertJsonPath('data.location', 'Sede abierta editada')
            ->assertJsonPath('data.start_date', '2026-10-01')
            ->assertJsonPath('data.end_date', '2026-10-02')
            ->assertJsonPath('data.status', TournamentStatus::InProgress->value)
            ->assertJsonPath('data.closed_at', null)
            ->assertJsonPath('data.start_date_lock_reason', null);

        $this->getJson($context->apiUrl("competitions/{$competition->id}"))
            ->assertOk()
            ->assertJsonPath('data.tournament_status', TournamentStatus::InProgress->value);

        $context->updateCompetitionViaApi($competition, [
            'name' => 'Competencia abierta editada',
        ])->assertOk()
            ->assertJsonPath('data.name', 'Competencia abierta editada')
            ->assertJsonPath('data.tournament_status', TournamentStatus::InProgress->value);
    }
}
