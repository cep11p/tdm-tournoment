<?php

namespace Tests\Feature\Tournament;

use App\Actions\Group\ApplyGroupManualTiebreakAction;
use App\Actions\Group\RegenerateRandomGroupsForCompetitionAction;
use App\Actions\Group\SetGroupEntryStatusAction;
use App\Actions\Tournament\ShowPublicTournamentAction;
use App\Actions\Tournament\ShowPublicTournamentCompetitionAction;
use App\Enums\CompetitionFormat;
use App\Enums\CompetitionType;
use App\Enums\GameStatus;
use App\Enums\GroupPlayerStatus;
use App\Enums\GroupPlayerStatusReason;
use App\Enums\ManualTiebreakReason;
use App\Enums\TournamentStatus;
use App\Models\Category;
use App\Models\Club;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\CompetitionEntryMember;
use App\Models\Game;
use App\Models\GameSet;
use App\Models\Group;
use App\Models\GroupManualTiebreak;
use App\Models\GroupManualTiebreakEntry;
use App\Models\Player;
use App\Models\Tournament;
use App\Support\Group\GroupFixtureOrder;
use App\Support\Group\GroupStandingsResolver;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

class PublicTournamentCompetitionGroupsTest extends TestCase
{
    private const GROUP_KEYS = ['id', 'name', 'participants', 'games', 'standings'];

    private const PARTICIPANT_KEYS = ['entry_id', 'display_name', 'status'];

    private const GAME_KEYS = [
        'id',
        'round',
        'match',
        'entry1_id',
        'entry2_id',
        'status',
        'winner_entry_id',
        'best_of',
        'sets_to_win',
        'sets',
    ];

    private const SET_KEYS = ['number', 'entry1_score', 'entry2_score'];

    private const STANDING_KEYS = ['provisional', 'pending_tiebreak', 'qualified_per_group', 'rows'];

    private const ROW_KEYS = [
        'entry_id',
        'position',
        'played',
        'won',
        'lost',
        'eligible_for_qualification',
        'qualification',
    ];

    private const FORBIDDEN_KEYS = [
        'player_id',
        'nickname',
        'club',
        'club_id',
        'category',
        'category_id',
        'checked_in_at',
        'status_reason',
        'status_notes',
        'notes',
        'reason',
        'members',
        'first_name',
        'last_name',
        'table_number',
        'playing_table_id',
        'created_at',
        'updated_at',
        'finished_at',
        'competition_id',
        'user_id',
        'sets_won',
        'points_for',
        'display_name_snapshot',
    ];

    public function test_singles_groups_follow_the_public_contract_and_hide_private_data(): void
    {
        $context = $this->tournamentContext();
        $tournament = $this->publish($this->tournament('Copa grupos'));
        $competition = $this->competition($tournament, 'Singles pública');
        $club = Club::query()->create(['name' => 'ClubSecreto', 'active' => true]);
        $category = Category::query()->create([
            'name' => 'CategoriaSecreta',
            'slug' => 'categoria-secreta',
            'active' => true,
        ]);
        $zeta = $this->player('Zeta', 'Pérez', [
            'nickname' => 'ApodoSecreto',
            'club_id' => $club->id,
            'category_id' => $category->id,
        ]);
        $ana = $this->player('Ana', 'García');
        $zetaEntry = $context->registerPlayer($competition, $zeta);
        $anaEntry = $context->registerPlayer($competition, $ana);
        $zetaEntry->forceFill(['display_name' => 'NombreInterno'])->save();
        CompetitionEntryMember::query()
            ->where('competition_entry_id', $zetaEntry->id)
            ->update(['checked_in_at' => now()]);

        $earlier = $context->createGroupWithPlayers($competition, [$zeta], 'Grupo B');
        $later = $context->createGroupWithPlayers($competition, [$ana], 'Grupo A');
        $this->assertLessThan($later->id, $earlier->id);

        app(SetGroupEntryStatusAction::class)($earlier, [
            'competition_entry_id' => $zetaEntry->id,
            'status' => GroupPlayerStatus::Withdrawn,
            'reason' => GroupPlayerStatusReason::Injury,
            'notes' => 'NotaSecreta de la baja',
        ]);

        $response = $this->getJson($this->groupsUrl($tournament, $competition));

        $response->assertOk()->assertHeader('Cache-Control', 'no-store, private');
        $groups = $response->json('data');
        $this->assertSame([$earlier->id, $later->id], array_column($groups, 'id'));
        $this->assertSame(['Grupo B', 'Grupo A'], array_column($groups, 'name'));
        $this->assertSame(self::GROUP_KEYS, array_keys($groups[0]));
        $this->assertSame(self::PARTICIPANT_KEYS, array_keys($groups[0]['participants'][0]));
        $this->assertSame([
            'entry_id' => $zetaEntry->id,
            'display_name' => 'Zeta Pérez',
            'status' => ['code' => 'withdrawn', 'label' => 'Retirado'],
        ], $groups[0]['participants'][0]);
        $this->assertSame('Ana García', $groups[1]['participants'][0]['display_name']);
        $this->assertSame(['code' => 'active', 'label' => 'Activo'], $groups[1]['participants'][0]['status']);
        $this->assertSame([], $groups[0]['games']);
        $this->assertSame(self::STANDING_KEYS, array_keys($groups[0]['standings']));
        $this->assertSame(self::ROW_KEYS, array_keys($groups[0]['standings']['rows'][0]));
        $this->assertFalse($groups[0]['standings']['rows'][0]['eligible_for_qualification']);
        $this->assertSame('ineligible', $groups[0]['standings']['rows'][0]['qualification']);
        $this->assertSame('pending', $groups[1]['standings']['rows'][0]['qualification']);
        $this->assertPublicPayload($response->json());
        $body = $response->getContent();
        $this->assertStringNotContainsString('ApodoSecreto', $body);
        $this->assertStringNotContainsString('ClubSecreto', $body);
        $this->assertStringNotContainsString('CategoriaSecreta', $body);
        $this->assertStringNotContainsString('NombreInterno', $body);
        $this->assertStringNotContainsString('NotaSecreta', $body);
        $this->assertStringNotContainsString('injury', $body);
        $this->assertStringNotContainsString('checked_in', $body);
        $this->assertStringNotContainsString((string) $zeta->id, $this->keysOnly($response->json()));

        $detail = $this->getJson('/api/v1/public/tournaments/'.$tournament->public_id.'/competitions/'.$competition->id);
        $detail->assertOk();
        $this->assertSame([
            'id', 'name', 'type', 'category', 'status', 'stage', 'participants_count', 'format', 'rules',
        ], array_keys($detail->json('data')));
        $this->assertStringNotContainsString('Zeta', $detail->getContent());
    }

    public function test_doubles_publish_both_full_names_in_member_order(): void
    {
        $context = $this->tournamentContext();
        $tournament = $this->publish($this->tournament('Dobles públicos'));
        $competition = $this->competition($tournament, 'Dobles pública', CompetitionType::Doubles);
        $players = [
            $this->player('Carlos', 'Pérez'),
            $this->player('Juan', 'García'),
            $this->player('Luis', 'Ruiz'),
            $this->player('Ana', 'López'),
        ];
        foreach ($players as $player) {
            $player->forceFill(['nickname' => 'Apodo'.$player->first_name])->save();
        }
        $first = $context->registerPair($competition, $players[0], $players[1]);
        $second = $context->registerPair($competition, $players[2], $players[3]);
        $first->forceFill(['display_name' => 'ParejaSecreta'])->save();
        $context->createGroupWithEntries($competition, [$second, $first], 'Grupo A');

        $response = $this->getJson($this->groupsUrl($tournament, $competition));

        $response->assertOk();
        $participants = $response->json('data.0.participants');
        $this->assertSame('Luis Ruiz / Ana López', $participants[0]['display_name']);
        $this->assertSame('Carlos Pérez / Juan García', $participants[1]['display_name']);
        $this->assertSame($second->id, $participants[0]['entry_id']);
        $this->assertSame($first->id, $participants[1]['entry_id']);
        $this->assertStringNotContainsString('ParejaSecreta', $response->getContent());
        $this->assertStringNotContainsString('ApodoCarlos', $response->getContent());
        $this->assertPublicPayload($response->json());
    }

    public function test_missing_unpublished_foreign_and_team_competitions_stay_hidden(): void
    {
        $context = $this->tournamentContext();
        $published = $this->publish($this->tournament('Publicado'));
        $unpublished = $this->tournament('Oculto');
        $singles = $this->competition($published, 'Singles');
        $foreign = $context->createCompetition();
        $foreign->forceFill(['name' => 'CompetenciaAjena'])->save();
        $context->createGroup($foreign, 'GrupoAjeno');
        $ownGroup = $context->createGroup($singles, 'GrupoPropio');
        $otherSingles = $this->competition($published, 'Otra singles');
        $context->createGroup($otherSingles, 'GrupoDeOtra');
        $team = $context->createTeamCompetition();
        $team->forceFill(['name' => 'EquiposSecretos'])->save();
        $this->publish($team->tournament);
        $knockout = $context->createKnockoutDirectCompetition();
        $knockout->forceFill(['name' => 'Cuadro directo'])->save();
        $this->publish($knockout->tournament);
        $context->createGroup($knockout, 'GrupoResidual');

        $this->getJson($this->groupsUrl($published, $singles))
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $ownGroup->id)
            ->assertJsonPath('data.0.name', 'GrupoPropio');

        $this->getJson('/api/v1/public/tournaments/'.$published->public_id.'/competitions/'.$otherSingles->id.'/groups')
            ->assertOk()
            ->assertJsonPath('data.0.name', 'GrupoDeOtra');

        $hidden = [
            [$this->groupsUrl($unpublished, $singles), ShowPublicTournamentAction::UNAVAILABLE],
            ['/api/v1/public/tournaments/'.Str::uuid().'/competitions/'.$singles->id.'/groups', ShowPublicTournamentAction::UNAVAILABLE],
            ['/api/v1/public/tournaments/no-es-uuid/competitions/'.$singles->id.'/groups', ShowPublicTournamentAction::UNAVAILABLE],
            [$this->groupsUrl($published, $foreign), ShowPublicTournamentCompetitionAction::UNAVAILABLE],
            ['/api/v1/public/tournaments/'.$published->public_id.'/competitions/01/groups', ShowPublicTournamentCompetitionAction::UNAVAILABLE],
            ['/api/v1/public/tournaments/'.$published->public_id.'/competitions/0/groups', ShowPublicTournamentCompetitionAction::UNAVAILABLE],
            ['/api/v1/public/tournaments/'.$published->public_id.'/competitions/abc/groups', ShowPublicTournamentCompetitionAction::UNAVAILABLE],
            [$this->groupsUrl($team->tournament, $team), ShowPublicTournamentCompetitionAction::UNAVAILABLE],
        ];

        foreach ($hidden as [$url, $message]) {
            $this->getJson($url)
                ->assertNotFound()
                ->assertHeader('Cache-Control', 'no-store, private')
                ->assertExactJson(['message' => $message]);
        }

        $foreignResponse = $this->getJson($this->groupsUrl($published, $foreign));
        $this->assertStringNotContainsString('CompetenciaAjena', $foreignResponse->getContent());
        $this->assertStringNotContainsString('GrupoAjeno', $foreignResponse->getContent());
        $this->assertStringNotContainsString('GrupoPropio', $foreignResponse->getContent());

        $teamResponse = $this->getJson($this->groupsUrl($team->tournament, $team));
        $this->assertStringNotContainsString('EquiposSecretos', $teamResponse->getContent());

        $knockoutResponse = $this->getJson($this->groupsUrl($knockout->tournament, $knockout));
        $knockoutResponse->assertOk()->assertExactJson(['data' => []]);
        $this->assertStringNotContainsString('GrupoResidual', $knockoutResponse->getContent());

        $empty = $this->competition($published, 'Sin grupos');
        $this->getJson($this->groupsUrl($published, $empty))
            ->assertOk()
            ->assertExactJson(['data' => []]);
    }

    public function test_admin_token_does_not_bypass_publication_or_modality(): void
    {
        $context = $this->tournamentContext();
        $hidden = $this->tournament('Solo admin');
        $competition = $this->competition($hidden, 'Oculta');
        $team = $context->createTeamCompetition();
        $this->publish($team->tournament);

        $this->getJson($this->groupsUrl($hidden, $competition), $this->authHeaders())
            ->assertNotFound()
            ->assertHeader('Cache-Control', 'no-store, private')
            ->assertJsonPath('message', ShowPublicTournamentAction::UNAVAILABLE);

        $this->getJson($this->groupsUrl($team->tournament, $team), $this->authHeaders())
            ->assertNotFound()
            ->assertJsonPath('message', ShowPublicTournamentCompetitionAction::UNAVAILABLE);
    }

    public function test_groups_route_rejects_writes_and_does_not_use_keycloak(): void
    {
        $tournament = $this->publish($this->tournament('Lectura'));
        $competition = $this->competition($tournament, 'Singles');
        $url = $this->groupsUrl($tournament, $competition);

        $this->getJson($url)->assertOk();
        $this->postJson($url)->assertMethodNotAllowed();
        $this->putJson($url)->assertMethodNotAllowed();
        $this->patchJson($url)->assertMethodNotAllowed();
        $this->deleteJson($url)->assertMethodNotAllowed();

        $route = app('router')->getRoutes()->getByName('public.tournaments.competitions.groups');
        $middleware = implode("\n", app('router')->gatherRouteMiddleware($route));
        $this->assertStringNotContainsString('auth.keycloak', $middleware);
        $this->assertTrue(
            str_contains($middleware, 'throttle:120,1')
            || str_contains($middleware, 'ThrottleRequests:120,1'),
        );
    }

    public function test_groups_route_is_rate_limited_with_the_public_budget(): void
    {
        $tournament = $this->publish($this->tournament('Cupo'));
        $competition = $this->competition($tournament, 'Singles');
        $url = $this->groupsUrl($tournament, $competition);

        for ($attempt = 0; $attempt < 120; $attempt++) {
            $this->getJson($url)->assertOk();
        }

        $this->getJson($url)->assertStatus(429);
    }

    public function test_group_without_matches_single_active_and_no_active_participants(): void
    {
        $context = $this->tournamentContext();
        $tournament = $this->publish($this->tournament('Casos de grupo'));
        $competition = $this->competition($tournament, 'Singles');
        $players = [
            $this->player('Uno', 'Activo'),
            $this->player('Dos', 'Baja'),
            $this->player('Tres', 'Fuera'),
            $this->player('Cuatro', 'Fuera'),
            $this->player('Cinco', 'Solo'),
        ];
        $entries = [];
        foreach ($players as $player) {
            $entries[] = $context->registerPlayer($competition, $player);
        }

        $waiting = $context->createGroupWithPlayers($competition, [$players[0], $players[1]], 'Sin fixture');
        $lone = $context->createGroupWithPlayers($competition, [$players[2], $players[3]], 'Un activo');
        $empty = $context->createGroupWithPlayers($competition, [$players[4]], 'Incompleto');
        $context->createGroup($competition, 'Vacío');

        app(SetGroupEntryStatusAction::class)($lone, [
            'competition_entry_id' => $entries[3]->id,
            'status' => GroupPlayerStatus::Disqualified,
            'reason' => GroupPlayerStatusReason::NoShow,
            'notes' => 'No publicar esta nota',
        ]);

        $groups = $this->getJson($this->groupsUrl($tournament, $competition))
            ->assertOk()
            ->json('data');

        $byName = collect($groups)->keyBy('name');

        $this->assertSame([], $byName['Sin fixture']['games']);
        $this->assertTrue($byName['Sin fixture']['standings']['provisional']);
        $this->assertSame('pending', $byName['Sin fixture']['standings']['rows'][0]['qualification']);
        $this->assertSame($waiting->id, $byName['Sin fixture']['id']);

        $loneRows = $byName['Un activo']['standings'];
        $this->assertFalse($loneRows['provisional']);
        $this->assertFalse($loneRows['pending_tiebreak']);
        $this->assertSame($entries[2]->id, $loneRows['rows'][0]['entry_id']);
        $this->assertTrue($loneRows['rows'][0]['eligible_for_qualification']);
        $this->assertSame('qualified', $loneRows['rows'][0]['qualification']);
        $this->assertSame($entries[3]->id, $loneRows['rows'][1]['entry_id']);
        $this->assertSame('ineligible', $loneRows['rows'][1]['qualification']);
        $this->assertSame('Descalificado', $byName['Un activo']['participants'][1]['status']['label']);

        $this->assertSame('pending', $byName['Incompleto']['standings']['rows'][0]['qualification']);
        $this->assertTrue($byName['Incompleto']['standings']['provisional']);
        $this->assertSame($empty->id, $byName['Incompleto']['id']);
        $this->assertSame([], $byName['Vacío']['participants']);
        $this->assertSame([], $byName['Vacío']['games']);
        $this->assertSame([], $byName['Vacío']['standings']['rows']);
        $this->assertStringNotContainsString('No publicar esta nota', $this->getJson($this->groupsUrl($tournament, $competition))->getContent());
        $this->assertStringNotContainsString('no_show', $this->getJson($this->groupsUrl($tournament, $competition))->getContent());
    }

    public function test_fixture_uses_effective_snapshots_and_withdrawal_does_not_invent_sets(): void
    {
        $context = $this->tournamentContext();
        $tournament = $this->publish($this->tournament('Fixture'));
        $competition = $this->competition($tournament, 'Singles', setsToWin: 2);
        $players = [
            $this->player('Ana', 'Activa'),
            $this->player('Beto', 'Baja'),
            $this->player('Ciro', 'Rival'),
        ];
        $entries = [];
        foreach ($players as $player) {
            $entries[] = $context->registerPlayer($competition, $player);
        }
        $group = $context->createGroupWithPlayers($competition, $players, 'Grupo A');
        $context->generateRoundRobin($group)->assertCreated();
        $games = Game::query()->where('group_id', $group->id)->get();
        $open = $context->findGameBetween($games, $players[0], $players[2]);
        $mismatch = $context->findGameBetween($games, $players[0], $players[1]);
        $closedWithoutSets = $context->findGameBetween($games, $players[1], $players[2]);

        $anaIsEntry1 = (int) $open->entry1_id === $entries[0]->id;
        $context->recordSet($open, 1, $anaIsEntry1 ? 11 : 5, $anaIsEntry1 ? 5 : 11)->assertOk();

        $betoIsEntry1 = (int) $mismatch->entry1_id === $entries[1]->id;
        $context->recordSet($mismatch, 1, $betoIsEntry1 ? 11 : 0, $betoIsEntry1 ? 0 : 11)->assertOk();
        $context->recordSet($mismatch, 2, $betoIsEntry1 ? 3 : 11, $betoIsEntry1 ? 11 : 3)->assertOk();

        app(SetGroupEntryStatusAction::class)($group, [
            'competition_entry_id' => $entries[1]->id,
            'status' => GroupPlayerStatus::Withdrawn,
            'reason' => GroupPlayerStatusReason::Personal,
            'notes' => 'Nota que no sale',
        ]);

        $competition->forceFill(['sets_to_win' => 9])->save();

        $payload = $this->getJson($this->groupsUrl($tournament, $competition))
            ->assertOk()
            ->json('data.0');
        $publicGames = collect($payload['games'])->keyBy('id');
        $orderedIds = GroupFixtureOrder::games($group)->pluck('id')->map(fn ($id) => (int) $id)->all();
        $this->assertSame($orderedIds, array_column($payload['games'], 'id'));

        $participantIds = array_column($payload['participants'], 'entry_id');
        foreach ($payload['games'] as $game) {
            $this->assertSame(self::GAME_KEYS, array_keys($game));
            $this->assertContains($game['entry1_id'], $participantIds);
            $this->assertContains($game['entry2_id'], $participantIds);
            $this->assertContains($game['status']['code'], ['pending', 'in_progress', 'finished']);
            $this->assertSame(3, $game['best_of']);
            $this->assertSame(2, $game['sets_to_win']);
        }
        $this->assertStringNotContainsString('"sets_to_win":9', json_encode($payload));

        $playing = $publicGames[$open->id];
        $this->assertSame(['code' => 'in_progress', 'label' => 'En juego'], $playing['status']);
        $this->assertNull($playing['winner_entry_id']);
        $this->assertSame([
            ['number' => 1, 'entry1_score' => $anaIsEntry1 ? 11 : 5, 'entry2_score' => $anaIsEntry1 ? 5 : 11],
        ], $playing['sets']);

        $wonByWithdrawal = $publicGames[$mismatch->id];
        $this->assertSame(['code' => 'finished', 'label' => 'Finalizado'], $wonByWithdrawal['status']);
        $this->assertSame($entries[0]->id, $wonByWithdrawal['winner_entry_id']);
        $this->assertCount(2, $wonByWithdrawal['sets']);
        $this->assertSame([1, 2], array_column($wonByWithdrawal['sets'], 'number'));
        $betoSide = $betoIsEntry1 ? 'entry1_score' : 'entry2_score';
        $this->assertSame(11, $wonByWithdrawal['sets'][0][$betoSide]);
        $this->assertNotSame(
            $entries[1]->id,
            $wonByWithdrawal['winner_entry_id'],
        );

        $withoutSets = $publicGames[$closedWithoutSets->id];
        $this->assertSame('finished', $withoutSets['status']['code']);
        $this->assertSame($entries[2]->id, $withoutSets['winner_entry_id']);
        $this->assertSame([], $withoutSets['sets']);
        $this->assertStringNotContainsString('walkover', json_encode($payload));
        $this->assertStringNotContainsString('Nota que no sale', json_encode($payload));
        $this->assertStringNotContainsString('personal', json_encode($payload));

        $rows = collect($payload['standings']['rows'])->keyBy('entry_id');
        $this->assertSame('ineligible', $rows[$entries[1]->id]['qualification']);
        $this->assertFalse($rows[$entries[1]->id]['eligible_for_qualification']);
        $this->assertTrue($payload['standings']['provisional']);
        $this->assertContains($rows[$entries[0]->id]['entry_id'], $participantIds);
        $this->assertContains($rows[$entries[2]->id]['entry_id'], $participantIds);
    }

    public function test_provisional_and_definitive_standings_match_the_sports_calculator(): void
    {
        $context = $this->tournamentContext();
        $tournament = $this->publish($this->tournament('Posiciones'));
        $competition = $this->competition($tournament, 'Singles', qualifiedPerGroup: 2);
        $players = [
            $this->player('Ana', 'Uno'),
            $this->player('Beto', 'Dos'),
            $this->player('Ciro', 'Tres'),
        ];
        foreach ($players as $player) {
            $context->registerPlayer($competition, $player);
        }
        $group = $context->createGroupWithPlayers($competition, $players);
        $context->generateRoundRobin($group)->assertCreated();
        $games = Game::query()->where('group_id', $group->id)->get();
        $this->finishMatch($context, $context->findGameBetween($games, $players[0], $players[1]), $players[0], $players[1]);

        $provisional = $this->getJson($this->groupsUrl($tournament, $competition))->assertOk()->json('data.0');
        $this->assertTrue($provisional['standings']['provisional']);
        $this->assertFalse($provisional['standings']['pending_tiebreak']);
        $this->assertSame(2, $provisional['standings']['qualified_per_group']);
        $this->assertStandingsMatchCalculator($group, $provisional['standings']['rows']);
        $this->assertSame('qualifying_zone', $provisional['standings']['rows'][0]['qualification']);
        $this->assertSame('qualifying_zone', $provisional['standings']['rows'][1]['qualification']);
        $this->assertSame('pending', $provisional['standings']['rows'][2]['qualification']);
        $this->assertNotContains('qualified', array_column($provisional['standings']['rows'], 'qualification'));

        $this->finishMatch($context, $context->findGameBetween($games, $players[0], $players[2]), $players[0], $players[2]);
        $this->finishMatch($context, $context->findGameBetween($games, $players[1], $players[2]), $players[1], $players[2]);

        $final = $this->getJson($this->groupsUrl($tournament, $competition))->assertOk()->json('data.0');
        $this->assertFalse($final['standings']['provisional']);
        $this->assertFalse($final['standings']['pending_tiebreak']);
        $this->assertStandingsMatchCalculator($group, $final['standings']['rows']);
        $this->assertSame(['qualified', 'qualified', 'not_qualified'], array_column($final['standings']['rows'], 'qualification'));
        $this->assertSame([2, 1, 0], array_column($final['standings']['rows'], 'won'));
    }

    public function test_manual_tiebreak_and_pending_ties_follow_the_calculator_without_notes(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->unresolvedTriple($context);
        $tournament = $this->publish($setup['competition']->tournament);
        $group = $setup['group'];
        $entries = $setup['entries'];
        $competition = $setup['competition'];
        $competition->forceFill(['qualified_per_group' => 2])->save();

        $pending = $this->getJson($this->groupsUrl($tournament, $competition))->assertOk()->json('data.0.standings');
        $this->assertFalse($pending['provisional']);
        $this->assertTrue($pending['pending_tiebreak']);
        $this->assertStandingsMatchCalculator($group, $pending['rows']);
        $this->assertSame(['pending_tiebreak', 'pending_tiebreak', 'pending_tiebreak'], array_column($pending['rows'], 'qualification'));

        $competition->forceFill(['qualified_per_group' => 3])->save();
        $inside = $this->getJson($this->groupsUrl($tournament, $competition))->assertOk()->json('data.0.standings');
        $this->assertTrue($inside['pending_tiebreak']);
        $this->assertSame(['qualified', 'qualified', 'qualified'], array_column($inside['rows'], 'qualification'));

        $competition->forceFill(['qualified_per_group' => 2])->save();
        app(ApplyGroupManualTiebreakAction::class)($group, [
            'entry_ids' => [$entries[1]->id, $entries[0]->id, $entries[2]->id],
            'reason' => ManualTiebreakReason::Draw,
            'notes' => 'Sorteo secreto',
        ]);

        $resolved = $this->getJson($this->groupsUrl($tournament, $competition))->assertOk()->json('data.0');
        $this->assertFalse($resolved['standings']['pending_tiebreak']);
        $this->assertStandingsMatchCalculator($group, $resolved['standings']['rows']);
        $this->assertSame(
            [$entries[1]->id, $entries[0]->id, $entries[2]->id],
            array_column($resolved['standings']['rows'], 'entry_id'),
        );
        $this->assertSame(['qualified', 'qualified', 'not_qualified'], array_column($resolved['standings']['rows'], 'qualification'));
        $this->assertStringNotContainsString('Sorteo secreto', json_encode($resolved));
        $this->assertStringNotContainsString('draw', json_encode($resolved));
    }

    public function test_tie_outside_the_cutoff_does_not_block_qualification_and_stale_tie_does(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->clearLeaderAndUnresolvedTrio($context);
        $tournament = $this->publish($setup['competition']->tournament);
        $competition = $setup['competition'];
        $group = $setup['group'];
        $leader = $setup['leader'];

        $competition->forceFill(['qualified_per_group' => 1])->save();
        $outside = $this->getJson($this->groupsUrl($tournament, $competition))->assertOk()->json('data.0.standings');
        $this->assertTrue($outside['pending_tiebreak']);
        $this->assertStandingsMatchCalculator($group, $outside['rows']);
        $this->assertSame($leader->id, $outside['rows'][0]['entry_id']);
        $this->assertSame('qualified', $outside['rows'][0]['qualification']);
        $this->assertSame(
            ['not_qualified', 'not_qualified', 'not_qualified'],
            array_column(array_slice($outside['rows'], 1), 'qualification'),
        );

        $competition->forceFill(['qualified_per_group' => 2])->save();
        $crossing = $this->getJson($this->groupsUrl($tournament, $competition))->assertOk()->json('data.0.standings');
        $this->assertSame('qualified', $crossing['rows'][0]['qualification']);
        $this->assertSame(
            ['pending_tiebreak', 'pending_tiebreak', 'pending_tiebreak'],
            array_column(array_slice($crossing['rows'], 1), 'qualification'),
        );

        $stale = GroupManualTiebreak::query()->create([
            'group_id' => $group->id,
            'reason' => ManualTiebreakReason::Draw,
            'notes' => 'Desempate viejo',
            'applied_at' => now(),
        ]);
        GroupManualTiebreakEntry::query()->create([
            'group_manual_tiebreak_id' => $stale->id,
            'competition_entry_id' => $leader->id,
            'position' => 1,
        ]);
        GroupManualTiebreakEntry::query()->create([
            'group_manual_tiebreak_id' => $stale->id,
            'competition_entry_id' => $crossing['rows'][1]['entry_id'],
            'position' => 2,
        ]);

        $blocked = $this->getJson($this->groupsUrl($tournament, $competition))->assertOk()->json('data.0.standings');
        $this->assertFalse($blocked['provisional']);
        $this->assertSame('pending', $blocked['rows'][0]['qualification']);
        $this->assertNotContains('qualified', array_column($blocked['rows'], 'qualification'));
        $this->assertNotContains('not_qualified', array_column($blocked['rows'], 'qualification'));
        $this->assertStringNotContainsString('Desempate viejo', json_encode($blocked));
    }

    public function test_regenerating_groups_replaces_the_public_payload(): void
    {
        $context = $this->tournamentContext();
        $tournament = $this->publish($this->tournament('Regeneración'));
        $competition = $this->competition($tournament, 'Singles');
        $players = [];
        for ($index = 1; $index <= 4; $index++) {
            $player = $this->player('Jugador'.$index, 'Sintetico');
            $context->registerPlayer($competition, $player);
            $players[] = $player;
        }
        $first = $context->createGroupWithPlayers($competition, [$players[0], $players[1]], 'Grupo viejo');
        $second = $context->createGroupWithPlayers($competition, [$players[2], $players[3]], 'Grupo otro');

        app(RegenerateRandomGroupsForCompetitionAction::class)($competition, 1);

        $groups = $this->getJson($this->groupsUrl($tournament, $competition))->assertOk()->json('data');
        $this->assertCount(1, $groups);
        $this->assertNotContains($first->id, array_column($groups, 'id'));
        $this->assertNotContains($second->id, array_column($groups, 'id'));
        $this->assertCount(4, $groups[0]['participants']);
        $this->assertNotEmpty($groups[0]['games']);
        $this->assertStringNotContainsString('Grupo viejo', json_encode($groups));
    }

    public function test_diagnostic_query_count_for_eight_groups_of_four_on_sqlite(): void
    {
        $context = $this->tournamentContext();
        $tournament = $this->publish($this->tournament('Medición'));
        $competition = $this->competition($tournament, 'Singles', setsToWin: 1);
        $players = [];
        for ($index = 1; $index <= 32; $index++) {
            $player = $this->player('Med'.$index, 'Sintetico');
            $context->registerPlayer($competition, $player);
            $players[] = $player;
        }

        foreach (array_chunk($players, 4) as $index => $chunk) {
            $group = $context->createGroupWithPlayers($competition, $chunk, 'Grupo '.$index);
            $context->generateRoundRobin($group)->assertCreated();
        }

        $games = Game::query()->where('competition_id', $competition->id)->get();
        foreach ($games as $game) {
            GameSet::query()->create([
                'game_id' => $game->id,
                'set_number' => 1,
                'player1_score' => 11,
                'player2_score' => 5,
            ]);
            $game->forceFill([
                'status' => GameStatus::Finished,
                'winner_entry_id' => $game->entry1_id,
                'finished_at' => now(),
            ])->save();
        }

        DB::flushQueryLog();
        DB::enableQueryLog();
        $response = $this->getJson($this->groupsUrl($tournament, $competition));
        $queries = DB::getQueryLog();
        DB::disableQueryLog();

        $response->assertOk();
        $groups = $response->json('data');
        $participants = array_sum(array_map(fn (array $group): int => count($group['participants']), $groups));
        $matches = array_sum(array_map(fn (array $group): int => count($group['games']), $groups));
        $sets = array_sum(array_map(
            fn (array $group): int => array_sum(array_map(fn (array $game): int => count($game['sets']), $group['games'])),
            $groups,
        ));
        $bytes = strlen($response->getContent());
        $queryCount = count($queries);

        $this->assertSame('sqlite', DB::connection()->getDriverName());
        $this->assertCount(8, $groups);
        $this->assertSame(32, $participants);
        $this->assertSame(48, $matches);
        $this->assertSame(48, $sets);
        fwrite(STDERR, sprintf(
            "PUB004C sqlite grupos=8 participantes=%d partidos=%d sets=%d consultas=%d bytes=%d\n",
            $participants,
            $matches,
            $sets,
            $queryCount,
            $bytes,
        ));
        $this->assertLessThan(250, $queryCount);
        $this->assertLessThan(120000, $bytes);
    }

    /**
     * @param  list<array<string, mixed>>  $rows
     */
    private function assertStandingsMatchCalculator(Group $group, array $rows): void
    {
        $result = app(GroupStandingsResolver::class)->calculate($group->fresh());
        $sport = $result->standings->values();

        $this->assertCount($sport->count(), $rows);

        foreach ($sport as $index => $standing) {
            $this->assertSame((int) $standing->competitionEntryId, $rows[$index]['entry_id']);
            $this->assertSame($index + 1, $rows[$index]['position']);
            $this->assertSame($standing->played(), $rows[$index]['played']);
            $this->assertSame($standing->won, $rows[$index]['won']);
            $this->assertSame($standing->lost, $rows[$index]['lost']);
            $this->assertSame($standing->eligibleForQualification, $rows[$index]['eligible_for_qualification']);
        }
    }

    /**
     * @param  array<int, array{int, int}>  $sets
     */
    private function finishMatch(
        TournamentTestContext $context,
        Game $game,
        Player $winner,
        Player $loser,
    ): void {
        $winnerIsEntry1 = (int) $game->singlesPlayer1Id() === $winner->id;
        $context->recordSet(
            $game,
            1,
            $winnerIsEntry1 ? 11 : 0,
            $winnerIsEntry1 ? 0 : 11,
        )->assertOk();
        $this->assertNotSame($loser->id, $winner->id);
    }

    /**
     * @return array{competition: Competition, group: Group, entries: list<CompetitionEntry>}
     */
    private function unresolvedTriple(TournamentTestContext $context): array
    {
        $competition = $context->createCompetition(3);
        $players = [
            $this->player('Ana', 'Ciclo'),
            $this->player('Beto', 'Ciclo'),
            $this->player('Ciro', 'Ciclo'),
        ];
        $entries = [];
        foreach ($players as $player) {
            $entries[] = $context->registerPlayer($competition, $player);
        }
        $group = $context->createGroupWithPlayers($competition, $players);
        $context->generateRoundRobin($group)->assertCreated();
        $games = Game::query()->where('group_id', $group->id)->get();
        $sets = [[11, 9], [11, 9], [9, 11], [11, 9]];
        $this->playSets($context, $context->findGameBetween($games, $players[0], $players[1]), $players[0], $sets);
        $this->playSets($context, $context->findGameBetween($games, $players[1], $players[2]), $players[1], $sets);
        $this->playSets($context, $context->findGameBetween($games, $players[2], $players[0]), $players[2], $sets);

        return compact('competition', 'group', 'entries');
    }

    /**
     * @return array{competition: Competition, group: Group, leader: CompetitionEntry}
     */
    private function clearLeaderAndUnresolvedTrio(TournamentTestContext $context): array
    {
        $competition = $context->createCompetition(3);
        $players = [
            $this->player('Lider', 'Claro'),
            $this->player('Nora', 'Empate'),
            $this->player('Omar', 'Empate'),
            $this->player('Paz', 'Empate'),
        ];
        $entries = [];
        foreach ($players as $player) {
            $entries[] = $context->registerPlayer($competition, $player);
        }
        $group = $context->createGroupWithPlayers($competition, $players);
        $context->generateRoundRobin($group)->assertCreated();
        $games = Game::query()->where('group_id', $group->id)->get();
        $straight = [[11, 0], [11, 0], [11, 0]];
        $cycle = [[11, 9], [11, 9], [9, 11], [11, 9]];
        $this->playSets($context, $context->findGameBetween($games, $players[0], $players[1]), $players[0], $straight);
        $this->playSets($context, $context->findGameBetween($games, $players[0], $players[2]), $players[0], $straight);
        $this->playSets($context, $context->findGameBetween($games, $players[0], $players[3]), $players[0], $straight);
        $this->playSets($context, $context->findGameBetween($games, $players[1], $players[2]), $players[1], $cycle);
        $this->playSets($context, $context->findGameBetween($games, $players[2], $players[3]), $players[2], $cycle);
        $this->playSets($context, $context->findGameBetween($games, $players[3], $players[1]), $players[3], $cycle);

        return [
            'competition' => $competition,
            'group' => $group,
            'leader' => $entries[0],
        ];
    }

    /**
     * @param  array<int, array{int, int}>  $sets
     */
    private function playSets(TournamentTestContext $context, Game $game, Player $left, array $sets): void
    {
        $leftIsEntry1 = (int) $game->singlesPlayer1Id() === $left->id;

        foreach ($sets as $index => [$leftScore, $rightScore]) {
            $context->recordSet(
                $game,
                $index + 1,
                $leftIsEntry1 ? $leftScore : $rightScore,
                $leftIsEntry1 ? $rightScore : $leftScore,
            )->assertOk();
        }
    }

    private function assertPublicPayload(array $payload): void
    {
        $this->assertSame(['data'], array_keys($payload));
        $forbidden = array_intersect($this->nestedKeys($payload), self::FORBIDDEN_KEYS);
        $this->assertSame([], array_values($forbidden));
    }

    /**
     * @param  array<string, mixed>  $payload
     * @return list<string>
     */
    private function nestedKeys(array $payload): array
    {
        $keys = [];

        foreach ($payload as $key => $value) {
            if (is_string($key)) {
                $keys[] = $key;
            }

            if (is_array($value)) {
                $keys = [...$keys, ...$this->nestedKeys($value)];
            }
        }

        return $keys;
    }

    private function keysOnly(array $payload): string
    {
        return implode(' ', $this->nestedKeys($payload));
    }

    private function groupsUrl(Tournament $tournament, Competition $competition): string
    {
        return '/api/v1/public/tournaments/'.$tournament->public_id.'/competitions/'.$competition->id.'/groups';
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

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function player(string $firstName, string $lastName, array $attributes = []): Player
    {
        return Player::query()->create([
            'first_name' => $firstName,
            'last_name' => $lastName,
            ...$attributes,
        ]);
    }

    private function competition(
        Tournament $tournament,
        string $name,
        CompetitionType $type = CompetitionType::Singles,
        int $setsToWin = 1,
        int $qualifiedPerGroup = 2,
    ): Competition {
        $bestOf = max(1, ($setsToWin * 2) - 1);

        return Competition::query()->create([
            'tournament_id' => $tournament->id,
            'name' => $name,
            'type' => $type,
            'category' => 'primera',
            'format' => CompetitionFormat::GroupsKnockout,
            'sets_to_win' => $setsToWin,
            'points_per_set' => 11,
            'qualified_per_group' => $qualifiedPerGroup,
            'group_stage_best_of' => $bestOf,
            'knockout_stage_best_of' => $bestOf,
            'semifinal_best_of' => $bestOf,
            'final_best_of' => $bestOf,
        ]);
    }
}
