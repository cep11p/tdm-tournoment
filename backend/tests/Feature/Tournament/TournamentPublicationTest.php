<?php

namespace Tests\Feature\Tournament;

use App\Actions\Tournament\CreateTournamentAction;
use App\Actions\Tournament\PublishTournamentAction;
use App\Actions\Tournament\UpdateTournamentAction;
use App\Enums\AuditAction;
use App\Enums\TournamentStatus;
use App\Models\Tournament;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\QueryException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Spatie\Activitylog\Models\Activity;
use Tests\TestCase;

class TournamentPublicationTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        $this->bootstrapKeycloak();
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        $this->resetKeycloakClock();

        parent::tearDown();
    }

    public function test_new_tournament_receives_a_public_id_and_starts_unpublished(): void
    {
        $response = $this->postJson('/api/v1/tournaments', [
            'name' => 'Apertura pública',
            'location' => 'Club Central',
            'start_date' => '2026-08-01',
        ], $this->authHeaders(['organizer']))->assertCreated();

        $publicId = $response->json('data.public_id');

        $this->assertMatchesRegularExpression(
            '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/',
            $publicId,
        );
        $response->assertJsonPath('data.published_at', null);
        $response->assertJsonPath('data.is_published', false);
        $response->assertJsonPath('data.status', 'draft');

        $created = Tournament::query()->create([
            'name' => 'Alta directa',
            'location' => 'Club',
            'start_date' => '2026-08-02',
            'status' => TournamentStatus::Draft,
        ]);

        $this->assertNotSame($publicId, $created->public_id);
        $this->assertFalse($created->isPublished());
        $this->assertNull($created->published_at);
    }

    public function test_create_action_assigns_public_id_when_model_events_are_disabled(): void
    {
        $tournament = Model::withoutEvents(fn (): Tournament => app(CreateTournamentAction::class)([
            'name' => 'Sin eventos',
            'location' => 'Club',
            'start_date' => '2026-08-01',
        ]));

        $this->assertMatchesRegularExpression(
            '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/',
            $tournament->public_id,
        );
        $this->assertFalse($tournament->fresh()->isPublished());
    }

    public function test_public_id_is_unique_and_not_regenerated_when_present(): void
    {
        $first = $this->tournament();
        $publicId = $first->public_id;

        try {
            Tournament::query()->create([
                'name' => 'Duplicado',
                'location' => 'Club',
                'start_date' => '2026-08-01',
                'status' => TournamentStatus::Draft,
                'public_id' => $publicId,
            ]);
            $this->fail('Un public_id repetido tiene que rechazarse.');
        } catch (QueryException) {
            $this->assertSame(1, Tournament::query()->where('public_id', $publicId)->count());
        }
    }

    public function test_publication_requires_tournaments_manage(): void
    {
        $tournament = $this->tournament();

        $this->postJson("/api/v1/tournaments/{$tournament->id}/publish")
            ->assertUnauthorized()
            ->assertJson(['message' => 'No autenticado.', 'code' => 'unauthenticated']);

        $this->postJson("/api/v1/tournaments/{$tournament->id}/unpublish")
            ->assertUnauthorized();

        foreach (['scorekeeper', 'player'] as $role) {
            $this->postJson("/api/v1/tournaments/{$tournament->id}/publish", [], $this->authHeaders([$role]))
                ->assertForbidden()
                ->assertJson(['message' => 'No autorizado.', 'code' => 'forbidden']);
        }

        foreach (['organizer', 'admin'] as $role) {
            $fresh = $this->tournament();
            $this->postJson("/api/v1/tournaments/{$fresh->id}/publish", [], $this->authHeaders([$role]))
                ->assertOk()
                ->assertJsonPath('data.is_published', true)
                ->assertJsonPath('data.public_id', $fresh->public_id);
        }

        $this->getJson('/api/v1/public/tournaments')->assertNotFound();
    }

    public function test_publication_does_not_change_sporting_status(): void
    {
        foreach ([TournamentStatus::Draft, TournamentStatus::InProgress, TournamentStatus::Finished] as $status) {
            $closedAt = $status === TournamentStatus::Finished ? Carbon::parse('2026-07-01 10:00:00') : null;
            $tournament = $this->tournament([
                'status' => $status,
                'closed_at' => $closedAt,
            ]);

            $this->postJson("/api/v1/tournaments/{$tournament->id}/publish", [], $this->authHeaders(['organizer']))
                ->assertOk()
                ->assertJsonPath('data.status', $status->value);

            $tournament->refresh();
            $this->assertSame($status, $tournament->status);
            $this->assertTrue($tournament->closed_at?->equalTo($closedAt) ?? $closedAt === null);

            $this->postJson("/api/v1/tournaments/{$tournament->id}/unpublish", [], $this->authHeaders(['organizer']))
                ->assertOk()
                ->assertJsonPath('data.status', $status->value)
                ->assertJsonPath('data.is_published', false);

            $tournament->refresh();
            $this->assertSame($status, $tournament->status);
            $this->assertTrue($tournament->closed_at?->equalTo($closedAt) ?? $closedAt === null);
            $this->assertSame($tournament->public_id, $tournament->fresh()->public_id);
        }
    }

    public function test_publish_and_unpublish_are_idempotent_and_republish_keeps_public_id(): void
    {
        Carbon::setTestNow('2026-12-15 12:00:00');
        $tournament = $this->tournament();
        $publicId = $tournament->public_id;
        $headers = $this->authHeaders(['organizer']);

        $this->postJson("/api/v1/tournaments/{$tournament->id}/publish", [], $headers)->assertOk();
        $publishedAt = $tournament->fresh()->published_at?->toIso8601String();

        Carbon::setTestNow('2026-12-15 13:00:00');
        Activity::query()->delete();

        $this->postJson("/api/v1/tournaments/{$tournament->id}/publish", [], $headers)
            ->assertOk()
            ->assertJsonPath('data.published_at', $publishedAt)
            ->assertJsonPath('data.public_id', $publicId);

        $this->assertSame(0, Activity::query()->where('description', AuditAction::TOURNAMENT_PUBLISHED->value)->count());

        $this->postJson("/api/v1/tournaments/{$tournament->id}/unpublish", [], $headers)->assertOk();
        Activity::query()->delete();
        $this->postJson("/api/v1/tournaments/{$tournament->id}/unpublish", [], $headers)
            ->assertOk()
            ->assertJsonPath('data.published_at', null)
            ->assertJsonPath('data.public_id', $publicId);
        $this->assertSame(0, Activity::query()->where('description', AuditAction::TOURNAMENT_UNPUBLISHED->value)->count());

        Carbon::setTestNow('2026-12-15 14:00:00');
        $this->postJson("/api/v1/tournaments/{$tournament->id}/publish", [], $headers)
            ->assertOk()
            ->assertJsonPath('data.public_id', $publicId);

        $this->assertNotSame($publishedAt, $tournament->fresh()->published_at?->toIso8601String());
    }

    public function test_edit_and_close_keep_public_id_and_publication(): void
    {
        $tournament = $this->tournament();
        $publicId = $tournament->public_id;
        $headers = $this->authHeaders(['organizer']);

        $this->postJson("/api/v1/tournaments/{$tournament->id}/publish", [], $headers)->assertOk();
        $publishedAt = $tournament->fresh()->published_at?->toIso8601String();

        $this->patchJson("/api/v1/tournaments/{$tournament->id}", [
            'name' => 'Nombre nuevo',
            'public_id' => '11111111-1111-1111-1111-111111111111',
            'published_at' => null,
        ], $headers)->assertOk()
            ->assertJsonPath('data.name', 'Nombre nuevo')
            ->assertJsonPath('data.public_id', $publicId)
            ->assertJsonPath('data.published_at', $publishedAt);

        app(UpdateTournamentAction::class)($tournament->fresh(), [
            'name' => 'Nombre interno',
            'public_id' => '22222222-2222-2222-2222-222222222222',
            'published_at' => null,
        ]);

        $tournament->refresh();
        $this->assertSame('Nombre interno', $tournament->name);
        $this->assertSame($publicId, $tournament->public_id);
        $this->assertSame($publishedAt, $tournament->published_at?->toIso8601String());

        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();
        $context->completeCompetitionThroughFinal($setup['competition']);
        $closable = $setup['competition']->tournament;
        $this->postJson("/api/v1/tournaments/{$closable->id}/publish", [], $headers)->assertOk();
        $closablePublicId = $closable->fresh()->public_id;
        $closablePublishedAt = $closable->fresh()->published_at?->toIso8601String();

        $this->postJson("/api/v1/tournaments/{$closable->id}/close", [], $headers)
            ->assertOk()
            ->assertJsonPath('data.status', 'finished')
            ->assertJsonPath('data.public_id', $closablePublicId)
            ->assertJsonPath('data.published_at', $closablePublishedAt)
            ->assertJsonPath('data.is_published', true);
    }

    public function test_publication_audit_records_the_actor_and_rolls_back_with_the_change(): void
    {
        $tournament = $this->tournament();
        $headers = $this->authHeaders(['organizer']);

        $this->postJson("/api/v1/tournaments/{$tournament->id}/publish", [], $headers)->assertOk();

        $activity = Activity::query()->where('description', AuditAction::TOURNAMENT_PUBLISHED->value)->sole();
        $this->assertSame('tournaments', $activity->log_name);
        $this->assertSame(Tournament::class, $activity->subject_type);
        $this->assertSame($tournament->id, $activity->subject_id);
        $this->assertSame('test-subject-1', data_get($activity->properties, 'actor.keycloak_id'));
        $this->assertNull(data_get($activity->properties, 'old.published_at'));
        $this->assertNotNull(data_get($activity->properties, 'new.published_at'));
        $this->assertSame($tournament->public_id, data_get($activity->properties, 'summary.public_id'));

        $this->postJson("/api/v1/tournaments/{$tournament->id}/unpublish", [], $headers)->assertOk();
        $unpublished = Activity::query()->where('description', AuditAction::TOURNAMENT_UNPUBLISHED->value)->sole();
        $this->assertSame('test-subject-1', data_get($unpublished->properties, 'actor.keycloak_id'));
        $this->assertNotNull(data_get($unpublished->properties, 'old.published_at'));
        $this->assertNull(data_get($unpublished->properties, 'new.published_at'));

        $other = $this->tournament();
        $activityBefore = Activity::query()->count();

        try {
            DB::transaction(function () use ($other): void {
                app(PublishTournamentAction::class)($other);

                throw new RuntimeException('forced rollback');
            });
        } catch (RuntimeException) {
            // expected
        }

        $this->assertFalse($other->fresh()->isPublished());
        $this->assertSame($activityBefore, Activity::query()->count());
    }

    /**
     * @param  array<string, mixed>  $overrides
     */
    private function tournament(array $overrides = []): Tournament
    {
        return Tournament::query()->create([
            'name' => 'Torneo publicación',
            'location' => 'Club',
            'start_date' => '2026-08-01',
            'status' => TournamentStatus::Draft,
            ...$overrides,
        ]);
    }
}
