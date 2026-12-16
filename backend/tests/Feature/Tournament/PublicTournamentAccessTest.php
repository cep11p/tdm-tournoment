<?php

namespace Tests\Feature\Tournament;

use App\Actions\Tournament\ShowPublicTournamentAction;
use App\Enums\TournamentStatus;
use App\Models\Tournament;
use Illuminate\Support\Str;
use Tests\TestCase;

class PublicTournamentAccessTest extends TestCase
{
    private const PUBLIC_KEYS = [
        'public_id',
        'name',
        'location',
        'start_date',
        'end_date',
        'status',
    ];

    public function test_published_tournament_is_readable_without_authentication(): void
    {
        $tournament = $this->publish($this->tournament('Copa pública', TournamentStatus::Draft));

        $this->getJson($this->publicUrl($tournament))
            ->assertOk()
            ->assertJsonPath('data.public_id', $tournament->public_id)
            ->assertJsonPath('data.name', 'Copa pública')
            ->assertJsonPath('data.location', 'Club Central')
            ->assertJsonPath('data.start_date', '2026-08-01')
            ->assertJsonPath('data.end_date', '2026-08-03')
            ->assertJsonPath('data.status.code', 'draft')
            ->assertJsonPath('data.status.label', 'Próximamente')
            ->assertJsonPath('data.id', null);

        $this->assertSame(['code', 'label'], array_keys($this->getJson($this->publicUrl($tournament))->json('data.status')));
        $this->assertStringNotContainsString('Borrador', $this->getJson($this->publicUrl($tournament))->getContent());
    }

    public function test_published_in_progress_and_finished_tournaments_stay_readable(): void
    {
        $inProgress = $this->publish($this->tournament('En juego', TournamentStatus::InProgress));
        $finished = $this->publish($this->tournament('Cerrado', TournamentStatus::Finished));

        $this->getJson($this->publicUrl($inProgress))
            ->assertOk()
            ->assertJsonPath('data.status.code', 'in_progress')
            ->assertJsonPath('data.status.label', 'En curso');
        $this->getJson($this->publicUrl($finished))
            ->assertOk()
            ->assertJsonPath('data.status.code', 'finished')
            ->assertJsonPath('data.status.label', 'Finalizado');
    }

    public function test_public_payload_exposes_only_the_allowed_attributes(): void
    {
        $tournament = $this->publish($this->tournament('Lista corta', TournamentStatus::Draft));

        $data = $this->getJson($this->publicUrl($tournament))->assertOk()->json('data');

        $this->assertSame(self::PUBLIC_KEYS, array_keys($data));
    }

    public function test_unpublished_missing_and_invalid_identifiers_share_the_same_not_found(): void
    {
        $unpublished = $this->tournament('Oculto', TournamentStatus::Draft);
        $missing = (string) Str::uuid();

        foreach ([
            $this->publicUrl($unpublished),
            '/api/v1/public/tournaments/'.$missing,
            '/api/v1/public/tournaments/no-es-uuid',
            '/api/v1/public/tournaments/'.$unpublished->id,
        ] as $url) {
            $this->getJson($url)
                ->assertNotFound()
                ->assertJsonPath('message', ShowPublicTournamentAction::UNAVAILABLE);
        }
    }

    public function test_admin_session_does_not_reveal_an_unpublished_tournament(): void
    {
        $this->bootstrapKeycloak();
        $tournament = $this->tournament('Solo admin', TournamentStatus::Draft);

        $this->getJson($this->publicUrl($tournament), $this->authHeaders())
            ->assertNotFound()
            ->assertJsonPath('message', ShowPublicTournamentAction::UNAVAILABLE);
    }

    public function test_unpublish_hides_the_url_and_republish_restores_the_same_one(): void
    {
        $tournament = $this->publish($this->tournament('Intermitente', TournamentStatus::Draft));
        $url = $this->publicUrl($tournament);

        $this->getJson($url)->assertOk()->assertHeader('Cache-Control', 'no-store, private');

        $tournament->forceFill(['published_at' => null])->save();
        $this->getJson($url)
            ->assertNotFound()
            ->assertHeader('Cache-Control', 'no-store, private')
            ->assertJsonPath('message', ShowPublicTournamentAction::UNAVAILABLE);

        $tournament->forceFill(['published_at' => now()])->save();
        $this->getJson($url)->assertOk()->assertJsonPath('data.public_id', $tournament->public_id);
    }

    public function test_renaming_keeps_the_public_url(): void
    {
        $tournament = $this->publish($this->tournament('Nombre viejo', TournamentStatus::Draft));
        $url = $this->publicUrl($tournament);

        $tournament->forceFill(['name' => 'Nombre nuevo'])->save();

        $this->getJson($url)
            ->assertOk()
            ->assertJsonPath('data.public_id', $tournament->public_id)
            ->assertJsonPath('data.name', 'Nombre nuevo');
    }

    public function test_public_route_rejects_mutations(): void
    {
        $tournament = $this->publish($this->tournament('Solo lectura', TournamentStatus::Draft));
        $url = $this->publicUrl($tournament);

        $this->postJson($url, ['name' => 'Otro'])->assertMethodNotAllowed();
        $this->putJson($url, ['name' => 'Otro'])->assertMethodNotAllowed();
        $this->patchJson($url, ['name' => 'Otro'])->assertMethodNotAllowed();
        $this->deleteJson($url)->assertMethodNotAllowed();
        $this->assertSame('Solo lectura', $tournament->fresh()->name);
    }

    private function tournament(string $name, TournamentStatus $status): Tournament
    {
        return Tournament::query()->create([
            'name' => $name,
            'location' => 'Club Central',
            'start_date' => '2026-08-01',
            'end_date' => '2026-08-03',
            'status' => $status,
        ]);
    }

    private function publish(Tournament $tournament): Tournament
    {
        $tournament->forceFill(['published_at' => now()])->save();

        return $tournament->fresh();
    }

    private function publicUrl(Tournament $tournament): string
    {
        return '/api/v1/public/tournaments/'.$tournament->public_id;
    }
}
