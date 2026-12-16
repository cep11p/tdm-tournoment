<?php

namespace Tests\Feature\Audit;

use App\Actions\Tournament\CreateTournamentAction;
use App\Enums\AuditAction;
use App\Models\Tournament;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Spatie\Activitylog\Models\Activity;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\TestCase;

class TournamentAuditTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    public function test_create_generates_one_activity_with_metadata(): void
    {
        $response = $this->postJson('/api/v1/tournaments', [
            'name' => 'Apertura 2026',
            'location' => 'Club Central',
            'start_date' => '2026-08-01',
            'end_date' => '2026-08-10',
        ]);

        $response->assertCreated();

        $this->assertDatabaseCount('activity_log', 1);

        $activity = Activity::query()->sole();

        $this->assertSame(AuditAction::TOURNAMENT_CREATED->value, $activity->description);
        $this->assertSame('tournaments', $activity->log_name);
        $this->assertSame(Tournament::class, $activity->subject_type);
        $this->assertSame('Apertura 2026', data_get($activity->properties, 'new.name'));
        $this->assertSame('Club Central', data_get($activity->properties, 'new.location'));
        $this->assertSame('2026-08-01', data_get($activity->properties, 'new.start_date'));
        $this->assertSame('draft', data_get($activity->properties, 'new.status'));
        $this->assertSame('Apertura 2026', data_get($activity->properties, 'summary.tournament_name'));
    }

    public function test_update_with_changes_generates_old_and_new(): void
    {
        $tournament = Tournament::query()->create([
            'name' => 'Original',
            'location' => 'Sede A',
            'start_date' => '2026-07-01',
            'status' => 'draft',
        ]);

        Activity::query()->delete();

        $this->patchJson("/api/v1/tournaments/{$tournament->id}", [
            'location' => 'Sede B',
            'start_date' => '2026-07-15',
        ])->assertOk();

        $activity = Activity::query()->sole();

        $this->assertSame(AuditAction::TOURNAMENT_UPDATED->value, $activity->description);
        $this->assertSame('Sede A', data_get($activity->properties, 'old.location'));
        $this->assertSame('Sede B', data_get($activity->properties, 'new.location'));
        $this->assertSame('2026-07-01', data_get($activity->properties, 'old.start_date'));
        $this->assertSame('2026-07-15', data_get($activity->properties, 'new.start_date'));
        $this->assertSame(['location', 'start_date'], data_get($activity->properties, 'summary.changed_fields'));
    }

    public function test_close_generates_one_activity_with_summary(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();
        $result = $context->completeCompetitionThroughFinal($setup['competition']);

        Activity::query()->delete();

        $tournament = $setup['competition']->tournament;

        $this->postJson("/api/v1/tournaments/{$tournament->id}/close", [], $this->authHeaders(['organizer']))
            ->assertOk();

        $activity = Activity::query()->sole();

        $this->assertSame(AuditAction::TOURNAMENT_CLOSED->value, $activity->description);
        $this->assertSame('tournaments', $activity->log_name);
        $this->assertContains(data_get($activity->properties, 'old.status'), ['draft', 'in_progress']);
        $this->assertNull(data_get($activity->properties, 'old.closed_at'));
        $this->assertSame('finished', data_get($activity->properties, 'new.status'));
        $this->assertNotNull(data_get($activity->properties, 'new.closed_at'));
        $this->assertSame(1, data_get($activity->properties, 'summary.completed_competitions'));
        $this->assertSame($result['champion']->id, data_get($activity->properties, 'summary.results.0.champion_id'));
    }

    public function test_failed_close_does_not_generate_activity(): void
    {
        $context = $this->tournamentContext();
        $tournament = $context->createTournament();

        Activity::query()->delete();

        $this->postJson("/api/v1/tournaments/{$tournament->id}/close", [], $this->authHeaders(['organizer']))
            ->assertUnprocessable();

        $this->assertDatabaseCount('activity_log', 0);
    }

    public function test_update_without_changes_does_not_generate_activity(): void
    {
        $tournament = Tournament::query()->create([
            'name' => 'Sin Cambios',
            'location' => 'Club',
            'start_date' => '2026-07-01',
            'status' => 'draft',
        ]);

        Activity::query()->delete();

        $this->patchJson("/api/v1/tournaments/{$tournament->id}", [
            'name' => 'Sin Cambios',
            'location' => 'Club',
            'start_date' => '2026-07-01',
        ])->assertOk();

        $this->assertDatabaseCount('activity_log', 0);
    }

    public function test_validation_error_does_not_generate_activity(): void
    {
        $this->postJson('/api/v1/tournaments', [
            'name' => '',
            'location' => '',
        ])->assertUnprocessable();

        $this->assertDatabaseCount('activity_log', 0);
    }

    public function test_transaction_rollback_does_not_persist_tournament_or_activity(): void
    {
        $tournamentCountBefore = Tournament::query()->count();
        $activityCountBefore = Activity::query()->count();

        try {
            DB::transaction(function (): void {
                app(CreateTournamentAction::class)([
                    'name' => 'Rollback Torneo',
                    'location' => 'Club',
                    'start_date' => '2026-07-01',
                    'status' => 'draft',
                ]);

                throw new RuntimeException('forced rollback');
            });
        } catch (RuntimeException) {
            // expected
        }

        $this->assertSame($tournamentCountBefore, Tournament::query()->count());
        $this->assertSame($activityCountBefore, Activity::query()->count());
    }
}
