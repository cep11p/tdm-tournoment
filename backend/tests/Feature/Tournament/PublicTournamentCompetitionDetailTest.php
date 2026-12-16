<?php

namespace Tests\Feature\Tournament;

use App\Actions\Tournament\ShowPublicTournamentAction;
use App\Actions\Tournament\ShowPublicTournamentCompetitionAction;
use App\Enums\CompetitionEntryStatus;
use App\Enums\CompetitionFormat;
use App\Enums\CompetitionType;
use App\Enums\ThirdPlaceMode;
use App\Enums\TournamentStatus;
use App\Models\Category;
use App\Models\Competition;
use App\Models\Tournament;
use Illuminate\Support\Str;
use Tests\TestCase;

class PublicTournamentCompetitionDetailTest extends TestCase
{
    private const PUBLIC_KEYS = [
        'id',
        'name',
        'type',
        'category',
        'status',
        'stage',
        'participants_count',
        'format',
        'rules',
    ];

    private const GROUP_RULE_KEYS = [
        'points_per_set',
        'group_stage_best_of',
        'qualified_per_group',
        'knockout_stage_best_of',
        'semifinal_best_of',
        'final_best_of',
        'third_place_mode',
    ];

    private const KNOCKOUT_RULE_KEYS = [
        'points_per_set',
        'knockout_stage_best_of',
        'semifinal_best_of',
        'final_best_of',
        'third_place_mode',
    ];

    private const FORBIDDEN_KEYS = [
        'tournament_id',
        'category_id',
        'next_action',
        'status_summary',
        'result_summary',
        'description',
        'team_size',
        'team_tie_format_id',
        'team_tie_format',
        'sets_to_win',
        'registrations_count',
        'games_count',
        'is_structure_editable',
        'structure_lock_reason',
        'is_registrations_editable',
        'registrations_lock_reason',
        'created_at',
        'updated_at',
        'public_id',
        'published_at',
        'manual',
    ];

    public function test_published_singles_exposes_only_the_public_detail_contract(): void
    {
        $context = $this->tournamentContext();
        $tournament = $this->publish($this->tournament('Copa pública'));
        $category = $this->category('Primera Pública', 'primera-publica');
        $competition = $this->competition($tournament, 'Singles primera', CompetitionType::Singles, [
            'category_id' => $category->id,
            'category' => $category->slug,
            'points_per_set' => 11,
            'group_stage_best_of' => 3,
            'qualified_per_group' => 2,
            'knockout_stage_best_of' => 5,
            'semifinal_best_of' => 5,
            'final_best_of' => 7,
            'third_place_mode' => ThirdPlaceMode::Playoff,
        ]);
        $players = $context->createPlayers(2);
        $players[0]->forceFill(['first_name' => 'JugadorSecreto', 'last_name' => 'Publico'])->save();
        $context->registerPlayer($competition, $players[0]);
        $withdrawn = $context->registerPlayer($competition, $players[1]);
        $withdrawn->forceFill(['status' => CompetitionEntryStatus::Withdrawn])->save();

        $response = $this->getJson($this->detailUrl($tournament, $competition));

        $response->assertOk()
            ->assertHeader('Cache-Control', 'no-store, private')
            ->assertJsonPath('data.id', $competition->id)
            ->assertJsonPath('data.name', 'Singles primera')
            ->assertJsonPath('data.type', 'singles')
            ->assertJsonPath('data.category', 'Primera Pública')
            ->assertJsonPath('data.participants_count', 2)
            ->assertJsonPath('data.status', ['code' => 'upcoming', 'label' => 'Próximamente'])
            ->assertJsonPath('data.stage', null)
            ->assertJsonPath('data.format.code', 'groups_knockout')
            ->assertJsonPath('data.format.label', CompetitionFormat::GroupsKnockout->label())
            ->assertJsonPath('data.format.has_group_stage', true)
            ->assertJsonPath('data.rules.points_per_set', 11)
            ->assertJsonPath('data.rules.group_stage_best_of', 3)
            ->assertJsonPath('data.rules.qualified_per_group', 2)
            ->assertJsonPath('data.rules.knockout_stage_best_of', 5)
            ->assertJsonPath('data.rules.semifinal_best_of', 5)
            ->assertJsonPath('data.rules.final_best_of', 7)
            ->assertJsonPath('data.rules.third_place_mode', [
                'code' => 'playoff',
                'label' => ThirdPlaceMode::Playoff->label(),
            ]);

        $payload = $response->json('data');
        $this->assertSame(self::PUBLIC_KEYS, array_keys($payload));
        $this->assertSame(['code', 'label'], array_keys($payload['status']));
        $this->assertSame(['code', 'label', 'has_group_stage'], array_keys($payload['format']));
        $this->assertSame(self::GROUP_RULE_KEYS, array_keys($payload['rules']));
        $this->assertSame(['code', 'label'], array_keys($payload['rules']['third_place_mode']));
        $this->assertPublicPayload($payload);
        $this->assertStringNotContainsString('JugadorSecreto', $response->getContent());
        $this->assertStringNotContainsString('Publico', $response->getContent());
        $this->assertStringNotContainsString('primera-publica', $response->getContent());
        $this->assertStringNotContainsString('sets_to_win', $response->getContent());
    }

    public function test_doubles_counts_pairs_and_keeps_the_summary_contract_unchanged(): void
    {
        $context = $this->tournamentContext();
        $tournament = $this->publish($this->tournament('Dobles públicos'));
        $competition = $this->competition($tournament, 'Dobles libres', CompetitionType::Doubles, [
            'third_place_mode' => ThirdPlaceMode::Shared,
        ]);
        $players = $context->createPlayers(2);
        $context->registerPair($competition, $players[0], $players[1]);

        $detail = $this->getJson($this->detailUrl($tournament, $competition));
        $detail->assertOk()
            ->assertJsonPath('data.type', 'doubles')
            ->assertJsonPath('data.participants_count', 1)
            ->assertJsonPath('data.rules.third_place_mode.code', 'shared')
            ->assertJsonPath('data.rules.third_place_mode.label', ThirdPlaceMode::Shared->label());

        $list = $this->getJson('/api/v1/public/tournaments/'.$tournament->public_id.'/competitions');
        $list->assertOk()->assertJsonCount(1, 'data');
        $item = $list->json('data.0');
        $this->assertSame([
            'id',
            'name',
            'type',
            'status',
            'stage',
            'participants_count',
        ], array_keys($item));
        $this->assertSame($detail->json('data.status'), $item['status']);
        $this->assertSame($detail->json('data.stage'), $item['stage']);
        $this->assertSame($detail->json('data.participants_count'), $item['participants_count']);
        $this->assertStringNotContainsString('format', $list->getContent());
        $this->assertStringNotContainsString('rules', $list->getContent());
        $this->assertStringNotContainsString('category', $list->getContent());
    }

    public function test_knockout_direct_omits_group_rules_that_remain_stored(): void
    {
        $context = $this->tournamentContext();
        $tournament = $this->publish($this->tournament('Eliminación directa'));
        $competition = $this->competition($tournament, 'Cuadro directo', CompetitionType::Singles, [
            'format' => CompetitionFormat::KnockoutDirect,
            'group_stage_best_of' => 3,
            'qualified_per_group' => 4,
            'knockout_stage_best_of' => 5,
            'semifinal_best_of' => 7,
            'final_best_of' => 7,
            'third_place_mode' => ThirdPlaceMode::None,
        ]);
        $players = $context->createPlayers(2);
        $context->registerPlayer($competition, $players[0]);
        $context->registerPlayer($competition, $players[1]);

        $response = $this->getJson($this->detailUrl($tournament, $competition));

        $response->assertOk()
            ->assertJsonPath('data.format', [
                'code' => 'knockout_direct',
                'label' => CompetitionFormat::KnockoutDirect->label(),
                'has_group_stage' => false,
            ])
            ->assertJsonPath('data.status', ['code' => 'upcoming', 'label' => 'Próximamente'])
            ->assertJsonPath('data.stage', ['code' => 'knockout', 'label' => 'Eliminatorias'])
            ->assertJsonPath('data.rules.third_place_mode.label', ThirdPlaceMode::None->label());

        $rules = $response->json('data.rules');
        $this->assertSame(self::KNOCKOUT_RULE_KEYS, array_keys($rules));
        $this->assertArrayNotHasKey('group_stage_best_of', $rules);
        $this->assertArrayNotHasKey('qualified_per_group', $rules);
        $this->assertSame(3, $competition->fresh()->group_stage_best_of);
        $this->assertSame(4, $competition->fresh()->qualified_per_group);
    }

    public function test_legacy_manual_format_is_presented_as_groups_knockout(): void
    {
        $tournament = $this->publish($this->tournament('Formato legacy'));
        $competition = $this->competition($tournament, 'Manual', CompetitionType::Singles, [
            'format' => CompetitionFormat::Manual,
            'group_stage_best_of' => 3,
            'qualified_per_group' => 2,
        ]);

        $response = $this->getJson($this->detailUrl($tournament, $competition));

        $response->assertOk()
            ->assertJsonPath('data.format.code', 'groups_knockout')
            ->assertJsonPath('data.format.label', CompetitionFormat::GroupsKnockout->label())
            ->assertJsonPath('data.format.has_group_stage', true)
            ->assertJsonPath('data.rules.group_stage_best_of', 3)
            ->assertJsonPath('data.rules.qualified_per_group', 2);

        $this->assertStringNotContainsString('manual', $response->getContent());
    }

    public function test_category_without_a_visible_name_is_null(): void
    {
        $tournament = $this->publish($this->tournament('Sin categoría visible'));
        $competition = $this->competition($tournament, 'Libre', CompetitionType::Singles, [
            'category' => 'slug-que-no-se-publica',
            'category_id' => null,
        ]);

        $this->getJson($this->detailUrl($tournament, $competition))
            ->assertOk()
            ->assertJsonPath('data.category', null);

        $this->assertStringNotContainsString('slug-que-no-se-publica', $this->getJson($this->detailUrl($tournament, $competition))->getContent());
    }

    public function test_group_stage_and_not_played_reuse_the_public_presentation(): void
    {
        $context = $this->tournamentContext();
        $pendingTournament = $this->publish($this->tournament('Con grupos'));
        $pending = $this->competition($pendingTournament, 'Grupos pendientes', CompetitionType::Singles);
        $context->createGroup($pending, 'Grupo A');

        $this->getJson($this->detailUrl($pendingTournament, $pending))
            ->assertOk()
            ->assertJsonPath('data.status', ['code' => 'upcoming', 'label' => 'Próximamente'])
            ->assertJsonPath('data.stage', ['code' => 'group_stage', 'label' => 'Fase de grupos']);

        $finished = $this->publish($this->tournament('Cerrado'));
        $unused = $this->competition($finished, 'Sin uso', CompetitionType::Singles);
        $registered = $this->competition($finished, 'Con inscripto', CompetitionType::Singles);
        $context->registerPlayer($registered, $context->createPlayers(1)[0]);
        $finished->forceFill(['status' => TournamentStatus::Finished])->save();

        $this->getJson($this->detailUrl($finished->fresh(), $unused))
            ->assertOk()
            ->assertJsonPath('data.status', ['code' => 'not_played', 'label' => 'No disputada'])
            ->assertJsonPath('data.stage', null)
            ->assertJsonPath('data.participants_count', 0);

        $this->getJson($this->detailUrl($finished->fresh(), $registered))
            ->assertOk()
            ->assertJsonPath('data.status', ['code' => 'upcoming', 'label' => 'Próximamente'])
            ->assertJsonPath('data.participants_count', 1);
    }

    public function test_hidden_missing_and_invalid_tournaments_keep_the_tournament_not_found(): void
    {
        $hidden = $this->tournament('Oculto');
        $competition = $this->competition($hidden, 'Privada', CompetitionType::Singles);
        $missing = (string) Str::uuid();

        foreach ([
            $this->detailUrl($hidden, $competition),
            '/api/v1/public/tournaments/'.$missing.'/competitions/'.$competition->id,
            '/api/v1/public/tournaments/no-es-uuid/competitions/'.$competition->id,
            '/api/v1/public/tournaments/'.$hidden->id.'/competitions/'.$competition->id,
        ] as $url) {
            $this->getJson($url)
                ->assertNotFound()
                ->assertHeader('Cache-Control', 'no-store, private')
                ->assertExactJson(['message' => ShowPublicTournamentAction::UNAVAILABLE]);
        }
    }

    public function test_missing_invalid_foreign_and_team_competitions_share_the_same_not_found(): void
    {
        $context = $this->tournamentContext();
        $tournament = $this->publish($this->tournament('Anfitrión'));
        $other = $this->publish($this->tournament('Ajeno'));
        $foreign = $this->competition($other, 'De otro torneo', CompetitionType::Doubles);
        $format = $context->createTeamTieFormat('Copa oculta');
        $team = $this->competition($tournament, 'Equipos ocultos', CompetitionType::Team, [
            'team_size' => 2,
            'team_tie_format_id' => $format->id,
        ]);
        $visible = $this->competition($tournament, 'Visible', CompetitionType::Singles);

        $urls = [
            $this->detailUrl($tournament, $visible).'999',
            '/api/v1/public/tournaments/'.$tournament->public_id.'/competitions/999999',
            '/api/v1/public/tournaments/'.$tournament->public_id.'/competitions/no-es-id',
            '/api/v1/public/tournaments/'.$tournament->public_id.'/competitions/01',
            '/api/v1/public/tournaments/'.$tournament->public_id.'/competitions/0',
            '/api/v1/public/tournaments/'.$tournament->public_id.'/competitions/-1',
            $this->detailUrl($tournament, $foreign),
            $this->detailUrl($tournament, $team),
        ];

        $bodies = [];

        foreach ($urls as $url) {
            $response = $this->getJson($url);
            $response->assertNotFound()
                ->assertHeader('Cache-Control', 'no-store, private')
                ->assertExactJson(['message' => ShowPublicTournamentCompetitionAction::UNAVAILABLE]);
            $bodies[] = $response->getContent();
        }

        $this->assertCount(1, array_unique($bodies));
        $this->assertStringNotContainsString('Equipos ocultos', $bodies[0]);
        $this->assertStringNotContainsString('De otro torneo', $bodies[0]);
        $this->getJson($this->detailUrl($tournament, $visible))->assertOk();
    }

    public function test_admin_session_does_not_reveal_a_competition_of_an_unpublished_tournament(): void
    {
        $this->bootstrapKeycloak();
        $tournament = $this->tournament('Solo admin');
        $competition = $this->competition($tournament, 'Privada', CompetitionType::Singles);

        $this->getJson($this->detailUrl($tournament, $competition), $this->authHeaders())
            ->assertNotFound()
            ->assertExactJson(['message' => ShowPublicTournamentAction::UNAVAILABLE]);
    }

    public function test_unpublish_hides_the_detail_and_republish_restores_it(): void
    {
        $tournament = $this->publish($this->tournament('Intermitente'));
        $competition = $this->competition($tournament, 'Singles', CompetitionType::Singles);
        $url = $this->detailUrl($tournament, $competition);

        $this->getJson($url)->assertOk()->assertHeader('Cache-Control', 'no-store, private');

        $tournament->forceFill(['published_at' => null])->save();
        $this->getJson($url)
            ->assertNotFound()
            ->assertHeader('Cache-Control', 'no-store, private')
            ->assertExactJson(['message' => ShowPublicTournamentAction::UNAVAILABLE]);

        $tournament->forceFill(['published_at' => now()])->save();
        $this->getJson($url)
            ->assertOk()
            ->assertJsonPath('data.id', $competition->id)
            ->assertJsonPath('data.name', 'Singles');
    }

    public function test_detail_route_rejects_mutations(): void
    {
        $tournament = $this->publish($this->tournament('Solo lectura'));
        $competition = $this->competition($tournament, 'Singles', CompetitionType::Singles);
        $url = $this->detailUrl($tournament, $competition);

        $this->postJson($url, [])->assertMethodNotAllowed();
        $this->putJson($url, [])->assertMethodNotAllowed();
        $this->patchJson($url, [])->assertMethodNotAllowed();
        $this->deleteJson($url)->assertMethodNotAllowed();
        $this->assertSame('Singles', $competition->fresh()->name);
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    private function assertPublicPayload(array $payload): void
    {
        $keys = $this->nestedKeys($payload);

        foreach (self::FORBIDDEN_KEYS as $key) {
            $this->assertNotContains($key, $keys);
        }
    }

    /**
     * @param  array<string, mixed>  $payload
     * @return list<string>
     */
    private function nestedKeys(array $payload): array
    {
        $keys = [];

        foreach ($payload as $key => $value) {
            $keys[] = (string) $key;

            if (is_array($value)) {
                $keys = [...$keys, ...$this->nestedKeys($value)];
            }
        }

        return $keys;
    }

    private function tournament(string $name): Tournament
    {
        return Tournament::query()->create([
            'name' => $name,
            'location' => 'Club Central',
            'start_date' => '2026-08-01',
            'end_date' => '2026-08-03',
            'status' => TournamentStatus::Draft,
        ]);
    }

    private function publish(Tournament $tournament): Tournament
    {
        $tournament->forceFill(['published_at' => now()])->save();

        return $tournament->fresh();
    }

    private function category(string $name, string $slug): Category
    {
        return Category::query()->create([
            'name' => $name,
            'slug' => $slug,
            'active' => true,
        ]);
    }

    /**
     * @param  array<string, mixed>  $overrides
     */
    private function competition(
        Tournament $tournament,
        string $name,
        CompetitionType $type,
        array $overrides = [],
    ): Competition {
        return Competition::query()->create([
            'tournament_id' => $tournament->id,
            'name' => $name,
            'type' => $type,
            'category' => 'primera',
            'format' => CompetitionFormat::GroupsKnockout,
            'sets_to_win' => 3,
            'points_per_set' => 11,
            ...$overrides,
        ]);
    }

    private function detailUrl(Tournament $tournament, Competition $competition): string
    {
        return '/api/v1/public/tournaments/'.$tournament->public_id.'/competitions/'.$competition->id;
    }
}
