<?php

namespace Tests\Feature\Tournament;

use App\Actions\Tournament\ShowPublicTournamentAction;
use App\Actions\Tournament\ShowPublicTournamentCompetitionAction;
use App\Enums\ThirdPlaceMode;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\Game;
use App\Models\Player;
use App\Models\Tournament;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

class PublicTournamentCompetitionBracketTest extends TestCase
{
    private const FORBIDDEN_KEYS = [
        'player_id',
        'nickname',
        'group_id',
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
        'champion',
        'configured_rules',
        'name',
        'group_origin',
        'display_name_snapshot',
        'side1_placeholder',
        'side2_placeholder',
    ];

    public function test_valid_competition_without_bracket_returns_the_empty_payload(): void
    {
        $context = $this->tournamentContext();
        $groups = $this->publish($context->createCompetition()->tournament);
        $direct = $this->publish($context->createKnockoutDirectCompetition()->tournament);

        foreach ([$groups, $direct] as $tournament) {
            $competition = $tournament->competitions()->firstOrFail();

            $this->getJson($this->bracketUrl($tournament, $competition))
                ->assertOk()
                ->assertHeader('Cache-Control', 'no-store, private')
                ->assertExactJson([
                    'data' => [
                        'available' => false,
                        'bracket' => null,
                        'participants' => [],
                        'rounds' => [],
                        'third_place' => null,
                    ],
                ]);
        }
    }

    public function test_hidden_competitions_stay_unavailable_with_or_without_a_token(): void
    {
        $context = $this->tournamentContext();
        $published = $this->publish($context->createCompetition()->tournament);
        $singles = $published->competitions()->firstOrFail();
        $unpublished = $context->createCompetition();
        $foreign = $context->createCompetition();
        $foreign->forceFill(['name' => 'CompetenciaAjena'])->save();
        $team = $context->createTeamCompetition();
        $team->forceFill(['name' => 'EquiposSecretos'])->save();
        $this->publish($team->tournament);

        $hidden = [
            [$this->bracketUrl($unpublished->tournament, $unpublished), ShowPublicTournamentAction::UNAVAILABLE],
            ['/api/v1/public/tournaments/'.Str::uuid().'/competitions/'.$singles->id.'/bracket', ShowPublicTournamentAction::UNAVAILABLE],
            ['/api/v1/public/tournaments/no-es-uuid/competitions/'.$singles->id.'/bracket', ShowPublicTournamentAction::UNAVAILABLE],
            [$this->bracketUrl($published, $foreign), ShowPublicTournamentCompetitionAction::UNAVAILABLE],
            ['/api/v1/public/tournaments/'.$published->public_id.'/competitions/999999/bracket', ShowPublicTournamentCompetitionAction::UNAVAILABLE],
            ['/api/v1/public/tournaments/'.$published->public_id.'/competitions/01/bracket', ShowPublicTournamentCompetitionAction::UNAVAILABLE],
            ['/api/v1/public/tournaments/'.$published->public_id.'/competitions/0/bracket', ShowPublicTournamentCompetitionAction::UNAVAILABLE],
            ['/api/v1/public/tournaments/'.$published->public_id.'/competitions/abc/bracket', ShowPublicTournamentCompetitionAction::UNAVAILABLE],
            [$this->bracketUrl($team->tournament, $team), ShowPublicTournamentCompetitionAction::UNAVAILABLE],
        ];

        foreach ($hidden as [$url, $message]) {
            foreach ([[], $this->authHeaders()] as $headers) {
                $response = $this->getJson($url, $headers)
                    ->assertNotFound()
                    ->assertHeader('Cache-Control', 'no-store, private')
                    ->assertExactJson(['message' => $message]);

                $this->assertStringNotContainsString('CompetenciaAjena', $response->getContent());
                $this->assertStringNotContainsString('EquiposSecretos', $response->getContent());
            }
        }
    }

    public function test_route_is_read_only_and_the_admin_bracket_stays_protected(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $this->publish($competition->tournament);
        $context->registerPlayers($competition, $context->createPlayers(2));
        $context->createBracket($competition)->assertCreated();
        $url = $this->bracketUrl($competition->tournament, $competition);

        $this->getJson($url)->assertOk();
        $this->postJson($url)->assertMethodNotAllowed();
        $this->putJson($url)->assertMethodNotAllowed();
        $this->patchJson($url)->assertMethodNotAllowed();
        $this->deleteJson($url)->assertMethodNotAllowed();

        $route = app('router')->getRoutes()->getByName('public.tournaments.competitions.bracket');
        $middleware = implode("\n", app('router')->gatherRouteMiddleware($route));
        $this->assertStringNotContainsString('auth.keycloak', $middleware);
        $this->assertTrue(
            str_contains($middleware, 'throttle:120,1')
            || str_contains($middleware, 'ThrottleRequests:120,1'),
        );

        $this->getJson('/api/v1/competitions/'.$competition->id.'/bracket')->assertUnauthorized();
    }

    public function test_direct_knockout_keeps_slot_identity_from_projection_to_persistence(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $competition->update(['third_place_mode' => ThirdPlaceMode::None]);
        $players = $context->createPlayers(4);
        $players[0]->forceFill(['nickname' => 'ApodoSecreto'])->save();
        $context->registerPlayer($competition, $players[0])
            ->forceFill(['display_name' => 'NombreInterno'])
            ->save();
        $context->registerPlayers($competition, array_slice($players, 1));
        $this->publish($competition->tournament);
        $context->createBracket($competition)->assertCreated();
        $bracket = $competition->brackets()->firstOrFail();
        $bracket->update(['name' => 'NombreInternoLlave']);

        $fresh = $this->payload($this->getJson($this->bracketUrl($competition->tournament, $competition)));
        $encoded = json_encode($fresh, JSON_THROW_ON_ERROR);
        $this->assertStringNotContainsString('ApodoSecreto', $encoded);
        $this->assertStringNotContainsString('NombreInterno', $encoded);
        $this->assertTrue($fresh['available']);
        $this->assertSame(['size' => 4, 'byes_count' => 0, 'rounds_count' => 2], $fresh['bracket']);
        $this->assertSame('Semifinal', $fresh['rounds'][0]['label']);
        $this->assertSame('persisted', $fresh['rounds'][0]['label_source']);
        $this->assertSame('Final', $fresh['rounds'][1]['label']);
        $this->assertSame('derived', $fresh['rounds'][1]['label_source']);
        $this->assertSame(['mode' => 'none', 'match' => null], $fresh['third_place']);
        $this->assertCount(4, $fresh['participants']);
        foreach ($fresh['participants'] as $participant) {
            $this->assertNull($participant['origin']);
            $this->assertMatchesRegularExpression('/^Jugador\d Test$/', $participant['display_name']);
        }

        $semifinal = $this->matchBySlot($fresh, 'main:1:1');
        $this->assertSame('persisted', $semifinal['persistence']);
        $this->assertNotNull($semifinal['game_id']);
        $this->assertFalse($semifinal['is_bye']);
        $this->assertSame(['code' => 'pending', 'label' => 'Pendiente'], $semifinal['status']);
        $this->assertSame([], $semifinal['sets']);
        $this->assertNull($semifinal['winner_entry_id']);
        $this->assertSame(['source' => 'effective', 'best_of' => 1, 'sets_to_win' => 1], $semifinal['rules']);
        $this->assertSame('confirmed', $semifinal['sides']['entry1']['kind']);
        $this->assertSame([], $semifinal['source_slots']);

        $projected = $this->matchBySlot($fresh, 'main:2:1');
        $this->assertProjectedUnknown($projected);
        $this->assertSame(['main:1:1', 'main:1:2'], $projected['source_slots']);
        $this->assertSame('winner', $projected['sides']['entry1']['source_role']);

        $roundOne = $context->bracketGamesForRound($bracket, 1);
        $context->finishGame($roundOne[0], $roundOne[0]->singlesPlayer1())->assertOk();
        $oneKnown = $this->payload($this->getJson($this->bracketUrl($competition->tournament, $competition)));
        $final = $this->matchBySlot($oneKnown, 'main:2:1');
        $winnerId = (int) $roundOne[0]->fresh()->winner_entry_id;
        $this->assertSame('projected', $final['persistence']);
        $this->assertNull($final['game_id']);
        $this->assertNull($final['winner_entry_id']);
        $this->assertSame([], $final['sets']);
        $this->assertSame('projected', $final['sides']['entry1']['kind']);
        $this->assertSame($winnerId, $final['sides']['entry1']['entry_id']);
        $this->assertSame('unknown', $final['sides']['entry2']['kind']);
        $finished = $this->matchBySlot($oneKnown, 'main:1:1');
        $this->assertSame(['code' => 'finished', 'label' => 'Finalizado'], $finished['status']);
        $this->assertSame($winnerId, $finished['winner_entry_id']);
        $this->assertSame(11, $finished['sets'][0]['entry1_score']);
        $this->assertSame(0, $finished['sets'][0]['entry2_score']);

        $context->finishGame($roundOne[1], $roundOne[1]->singlesPlayer1())->assertOk();
        $bothKnown = $this->payload($this->getJson($this->bracketUrl($competition->tournament, $competition)));
        $stillProjected = $this->matchBySlot($bothKnown, 'main:2:1');
        $this->assertSame('projected', $stillProjected['sides']['entry1']['kind']);
        $this->assertSame('projected', $stillProjected['sides']['entry2']['kind']);
        $this->assertNotNull($stillProjected['sides']['entry1']['entry_id']);
        $this->assertNotNull($stillProjected['sides']['entry2']['entry_id']);

        $context->generateBracketNextRound($bracket)->assertCreated();
        $persisted = $this->payload($this->getJson($this->bracketUrl($competition->tournament, $competition)));
        $sameSlot = $this->matchBySlot($persisted, 'main:2:1');
        $this->assertSame('persisted', $persisted['rounds'][1]['label_source']);
        $this->assertSame('Final', $persisted['rounds'][1]['label']);
        $this->assertSame('persisted', $sameSlot['persistence']);
        $this->assertNotNull($sameSlot['game_id']);
        $this->assertSame($stillProjected['sides']['entry1']['entry_id'], $sameSlot['sides']['entry1']['entry_id']);
        $this->assertSame($stillProjected['sides']['entry2']['entry_id'], $sameSlot['sides']['entry2']['entry_id']);
        $this->assertSame('confirmed', $sameSlot['sides']['entry1']['kind']);
        $this->assertSame('confirmed', $sameSlot['sides']['entry2']['kind']);
        $this->assertSame(['main:1:1', 'main:1:2'], $sameSlot['source_slots']);
        $this->assertSame(['code' => 'pending', 'label' => 'Pendiente'], $sameSlot['status']);
        $this->assertNull($sameSlot['winner_entry_id']);
        $this->assertSame(['source' => 'effective', 'best_of' => 1, 'sets_to_win' => 1], $sameSlot['rules']);
    }

    public function test_correction_replaces_the_projected_winner_on_the_next_read(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $competition->update(['third_place_mode' => ThirdPlaceMode::None]);
        $context->registerPlayers($competition, $context->createPlayers(4));
        $this->publish($competition->tournament);
        $context->createBracket($competition)->assertCreated();
        $game = $context->bracketGamesForRound($competition->brackets()->firstOrFail(), 1)->first();
        $context->finishGame($game, $game->singlesPlayer1())->assertOk();
        $game = $game->fresh();
        $originalWinner = (int) $game->winner_entry_id;
        $replacement = (int) $game->entry1_id === $originalWinner
            ? (int) $game->entry2_id
            : (int) $game->entry1_id;

        $before = $this->payload($this->getJson($this->bracketUrl($competition->tournament, $competition)));
        $this->assertSame($originalWinner, $this->matchBySlot($before, 'main:2:1')['sides']['entry1']['entry_id']);

        $context->correctResult($game, 'MotivoSecretoCorreccion', [
            ['player1_score' => (int) $game->entry1_id === $replacement ? 11 : 0, 'player2_score' => (int) $game->entry2_id === $replacement ? 11 : 0],
        ])->assertOk();

        $after = $this->payload($this->getJson($this->bracketUrl($competition->tournament, $competition)));
        $projected = $this->matchBySlot($after, 'main:2:1');
        $this->assertSame($replacement, $projected['sides']['entry1']['entry_id']);
        $this->assertSame('projected', $projected['persistence']);
        $this->assertNull($projected['game_id']);
        $this->assertNull($projected['winner_entry_id']);
        $this->assertStringNotContainsString('MotivoSecretoCorreccion', json_encode($after, JSON_THROW_ON_ERROR));
    }

    public function test_bye_semifinal_does_not_invent_a_third_place_match(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $competition->update(['third_place_mode' => ThirdPlaceMode::Playoff]);
        $context->registerPlayers($competition, $context->createPlayers(3));
        $this->publish($competition->tournament);
        $context->createBracket($competition)->assertCreated();

        $data = $this->payload($this->getJson($this->bracketUrl($competition->tournament, $competition)));
        $this->assertSame(4, $data['bracket']['size']);
        $this->assertSame(1, $data['bracket']['byes_count']);
        $this->assertSame('playoff', $data['third_place']['mode']);
        $this->assertNull($data['third_place']['match']);

        $bye = collect($data['rounds'][0]['matches'])->firstWhere('is_bye', true);
        $this->assertNotNull($bye);
        $this->assertSame('persisted', $bye['persistence']);
        $this->assertSame('bye', $bye['sides']['entry2']['kind']);
        $this->assertNull($bye['sides']['entry2']['entry_id']);
        $this->assertNull($bye['rules']);
        $this->assertSame([], $bye['sets']);
        $this->assertSame($bye['sides']['entry1']['entry_id'], $bye['winner_entry_id']);
        $this->assertSame(['code' => 'finished', 'label' => 'Finalizado'], $bye['status']);

        $final = $this->matchBySlot($data, 'main:2:1');
        $this->assertSame('projected', $final['persistence']);
        $this->assertFalse($final['is_bye']);
        $projectedIds = array_filter([
            $final['sides']['entry1']['entry_id'],
            $final['sides']['entry2']['entry_id'],
        ]);
        $this->assertSame([$bye['winner_entry_id']], array_values($projectedIds));
    }

    public function test_two_player_bracket_has_only_the_final(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $context->registerPlayers($competition, $context->createPlayers(2));
        $this->publish($competition->tournament);
        $context->createBracket($competition)->assertCreated();

        $data = $this->payload($this->getJson($this->bracketUrl($competition->tournament, $competition)));
        $this->assertSame(['size' => 2, 'byes_count' => 0, 'rounds_count' => 1], $data['bracket']);
        $this->assertCount(1, $data['rounds']);
        $this->assertSame('Final', $data['rounds'][0]['label']);
        $this->assertSame('persisted', $data['rounds'][0]['label_source']);
        $this->assertCount(1, $data['rounds'][0]['matches']);
        $this->assertSame('main:1:1', $data['rounds'][0]['matches'][0]['slot']);
        $this->assertSame(['mode' => 'shared', 'match' => null], $data['third_place']);
    }

    public function test_group_origins_remain_on_later_rounds_without_internal_names(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();
        $competition = $setup['competition'];
        $competition->update(['third_place_mode' => ThirdPlaceMode::None]);
        $setup['playerOne']->forceFill(['nickname' => 'ApodoSecreto'])->save();
        CompetitionEntry::query()
            ->where('competition_id', $competition->id)
            ->first()
            ->forceFill(['display_name' => 'NombreInterno'])
            ->save();
        $this->publish($competition->tournament);
        $context->createBracket($competition)->assertCreated();
        $bracket = $competition->brackets()->firstOrFail();
        $bracket->update(['name' => 'NombreInternoLlave']);

        $data = $this->payload($this->getJson($this->bracketUrl($competition->tournament, $competition)));
        $this->assertSame('Semifinal', $data['rounds'][0]['label']);
        $this->assertSame('persisted', $data['rounds'][0]['label_source']);
        $this->assertSame('Final', $data['rounds'][1]['label']);
        $this->assertSame('derived', $data['rounds'][1]['label_source']);
        $this->assertCount(4, $data['participants']);
        foreach ($data['participants'] as $participant) {
            $this->assertSame(['group_name', 'position'], array_keys($participant['origin']));
            $this->assertContains($participant['origin']['group_name'], ['Grupo A', 'Grupo B']);
            $this->assertContains($participant['origin']['position'], [1, 2]);
        }

        foreach ($context->bracketGamesForRound($bracket, 1) as $game) {
            $context->finishGame($game, $game->singlesPlayer1())->assertOk();
        }

        $context->generateBracketNextRound($bracket)->assertCreated();
        $later = $this->payload($this->getJson($this->bracketUrl($competition->tournament, $competition)));
        $final = $this->matchBySlot($later, 'main:2:1');
        $this->assertSame('confirmed', $final['sides']['entry1']['kind']);
        $this->assertSame('confirmed', $final['sides']['entry2']['kind']);
        $ids = array_column($later['participants'], 'entry_id');
        $this->assertContains($final['sides']['entry1']['entry_id'], $ids);
        $this->assertContains($final['sides']['entry2']['entry_id'], $ids);
        foreach ($later['participants'] as $participant) {
            if (in_array($participant['entry_id'], [$final['sides']['entry1']['entry_id'], $final['sides']['entry2']['entry_id']], true)) {
                $this->assertNotNull($participant['origin']);
            }
        }
    }

    public function test_simulated_qualifying_label_is_echoed_and_not_rewritten(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createFourQualifierGroupPhase()['competition'];
        $this->publish($competition->tournament);
        $context->createBracket($competition)->assertCreated();
        $url = $this->bracketUrl($competition->tournament, $competition);

        $generated = $this->payload($this->getJson($url));
        $this->assertSame('Semifinal', $generated['rounds'][0]['label']);
        $this->assertSame('persisted', $generated['rounds'][0]['label_source']);

        Game::query()
            ->where('bracket_id', $competition->brackets()->value('id'))
            ->where('bracket_round', 1)
            ->update(['round' => 'Ronda clasificatoria']);

        $simulated = $this->payload($this->getJson($url));
        $this->assertSame('Ronda clasificatoria', $simulated['rounds'][0]['label']);
        $this->assertSame('persisted', $simulated['rounds'][0]['label_source']);
        $this->assertSame('Final', $simulated['rounds'][1]['label']);
        $this->assertSame('derived', $simulated['rounds'][1]['label_source']);
    }

    public function test_doubles_use_member_order_and_group_origin(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createDoublesCompetition();
        $ana = Player::query()->create(['first_name' => 'Ana', 'last_name' => 'Pérez', 'nickname' => 'ApodoSecreto']);
        $luis = Player::query()->create(['first_name' => 'Luis', 'last_name' => 'Gómez']);
        $others = $context->createPlayers(6);
        $entries = $context->registerPairs($competition, [
            [$ana, $luis],
            [$others[0], $others[1]],
            [$others[2], $others[3]],
            [$others[4], $others[5]],
        ]);
        $entries[0]->forceFill(['display_name' => 'NombreInterno'])->save();
        $groupA = $context->createGroup($competition, 'Grupo A');
        $groupB = $context->createGroup($competition, 'Grupo B');
        $context->assignEntryToGroupViaApi($groupA, $entries[0])->assertCreated();
        $context->assignEntryToGroupViaApi($groupA, $entries[1])->assertCreated();
        $context->assignEntryToGroupViaApi($groupB, $entries[2])->assertCreated();
        $context->assignEntryToGroupViaApi($groupB, $entries[3])->assertCreated();
        $context->generateRoundRobin($groupA)->assertCreated();
        $context->generateRoundRobin($groupB)->assertCreated();
        $context->finishGameByEntryViaApi(
            $context->findGameBetweenEntries(Game::query()->where('group_id', $groupA->id)->get(), $entries[0]->id, $entries[1]->id),
            (int) $entries[0]->id,
        )->assertOk();
        $context->finishGameByEntryViaApi(
            $context->findGameBetweenEntries(Game::query()->where('group_id', $groupB->id)->get(), $entries[2]->id, $entries[3]->id),
            (int) $entries[2]->id,
        )->assertOk();
        $this->publish($competition->tournament);
        $context->createBracket($competition)->assertCreated();

        $data = $this->payload($this->getJson($this->bracketUrl($competition->tournament, $competition)));
        $pair = collect($data['participants'])->firstWhere('entry_id', $entries[0]->id);
        $this->assertSame('Ana Pérez / Luis Gómez', $pair['display_name']);
        $this->assertSame(['group_name' => 'Grupo A', 'position' => 1], $pair['origin']);
        $this->assertStringNotContainsString('ApodoSecreto', json_encode($data, JSON_THROW_ON_ERROR));
        $this->assertStringNotContainsString('NombreInterno', json_encode($data, JSON_THROW_ON_ERROR));
    }

    public function test_effective_rules_follow_each_persisted_round_and_stay_null_when_projected(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $competition->update([
            'third_place_mode' => ThirdPlaceMode::None,
            'knockout_stage_best_of' => 1,
            'semifinal_best_of' => 3,
            'final_best_of' => 5,
        ]);
        $context->registerPlayers($competition, $context->createPlayers(8));
        $this->publish($competition->tournament);
        $context->createBracket($competition)->assertCreated();
        $url = $this->bracketUrl($competition->tournament, $competition);

        $quarters = $this->payload($this->getJson($url));
        $this->assertSame('Cuartos de final', $quarters['rounds'][0]['label']);
        $this->assertSame(['source' => 'effective', 'best_of' => 1, 'sets_to_win' => 1], $quarters['rounds'][0]['matches'][0]['rules']);
        $this->assertNull($this->matchBySlot($quarters, 'main:2:1')['rules']);
        $this->assertNull($this->matchBySlot($quarters, 'main:3:1')['rules']);

        $bracket = $competition->brackets()->firstOrFail();
        foreach ($context->bracketGamesForRound($bracket, 1) as $game) {
            $context->finishGame($game, $game->singlesPlayer1())->assertOk();
        }
        $context->generateBracketNextRound($bracket)->assertCreated();

        $semifinals = $this->payload($this->getJson($url));
        $this->assertSame(['source' => 'effective', 'best_of' => 3, 'sets_to_win' => 2], $this->matchBySlot($semifinals, 'main:2:1')['rules']);
        $this->assertSame('projected', $this->matchBySlot($semifinals, 'main:3:1')['persistence']);
        $this->assertNull($this->matchBySlot($semifinals, 'main:3:1')['rules']);
    }

    public function test_in_progress_match_exposes_real_sets_without_a_winner(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition(2);
        $context->registerPlayers($competition, $context->createPlayers(2));
        $this->publish($competition->tournament);
        $context->createBracket($competition)->assertCreated();
        $game = $context->bracketGamesForRound($competition->brackets()->firstOrFail(), 1)->first();
        $context->recordSet($game, 1, 11, 8)->assertOk();

        $match = $this->matchBySlot(
            $this->payload($this->getJson($this->bracketUrl($competition->tournament, $competition))),
            'main:1:1',
        );
        $this->assertSame(['code' => 'in_progress', 'label' => 'En juego'], $match['status']);
        $this->assertSame([['number' => 1, 'entry1_score' => 11, 'entry2_score' => 8]], $match['sets']);
        $this->assertNull($match['winner_entry_id']);
        $this->assertSame(['source' => 'effective', 'best_of' => 3, 'sets_to_win' => 2], $match['rules']);
    }

    public function test_third_place_modes_follow_the_domain_geometry(): void
    {
        $context = $this->tournamentContext();
        $shared = $this->directBracket($context, 4, ThirdPlaceMode::Shared);
        $sharedData = $this->payload($this->getJson($this->bracketUrl($shared->tournament, $shared)));
        $this->assertSame(['mode' => 'shared', 'match' => null], $sharedData['third_place']);
        $this->assertStringNotContainsString('Tercer puesto compartido', json_encode($sharedData, JSON_THROW_ON_ERROR));

        $none = $this->directBracket($context, 4, ThirdPlaceMode::None);
        $this->assertSame(
            ['mode' => 'none', 'match' => null],
            $this->payload($this->getJson($this->bracketUrl($none->tournament, $none)))['third_place'],
        );

        $playoff = $this->directBracket($context, 4, ThirdPlaceMode::Playoff);
        $url = $this->bracketUrl($playoff->tournament, $playoff);
        $projected = $this->payload($this->getJson($url))['third_place']['match'];
        $this->assertSame('third_place', $projected['slot']);
        $this->assertSame('projected', $projected['persistence']);
        $this->assertSame('third_place', $projected['purpose']);
        $this->assertSame(['main:1:1', 'main:1:2'], $projected['source_slots']);
        $this->assertSame('loser', $projected['sides']['entry1']['source_role']);
        $this->assertSame('unknown', $projected['sides']['entry1']['kind']);
        $this->assertSame('unknown', $projected['sides']['entry2']['kind']);
        $this->assertNull($projected['rules']);

        $bracket = $playoff->brackets()->firstOrFail();
        $semis = $context->bracketGamesForRound($bracket, 1);
        foreach ($semis as $game) {
            $context->finishGame($game, $game->singlesPlayer1())->assertOk();
        }

        $known = $this->payload($this->getJson($url))['third_place']['match'];
        $this->assertSame('projected', $known['persistence']);
        $this->assertNull($known['game_id']);
        $this->assertSame('projected', $known['sides']['entry1']['kind']);
        $this->assertSame('projected', $known['sides']['entry2']['kind']);
        $this->assertNotSame(
            (int) $semis[0]->fresh()->winner_entry_id,
            $known['sides']['entry1']['entry_id'],
        );

        $context->generateBracketNextRound($bracket)->assertCreated();
        $created = $this->payload($this->getJson($url))['third_place']['match'];
        $this->assertSame('persisted', $created['persistence']);
        $this->assertSame('third_place', $created['slot']);
        $this->assertNotNull($created['game_id']);
        $this->assertSame($known['sides']['entry1']['entry_id'], $created['sides']['entry1']['entry_id']);
        $this->assertSame($known['sides']['entry2']['entry_id'], $created['sides']['entry2']['entry_id']);
        $this->assertSame('confirmed', $created['sides']['entry1']['kind']);
        $this->assertSame(['code' => 'pending', 'label' => 'Pendiente'], $created['status']);
        $this->assertNull($created['winner_entry_id']);
        $this->assertSame([], $created['sets']);
        $this->assertSame(['source' => 'effective', 'best_of' => 1, 'sets_to_win' => 1], $created['rules']);
    }

    public function test_finished_competition_still_returns_the_bracket(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $competition->update(['third_place_mode' => ThirdPlaceMode::None]);
        $context->registerPlayers($competition, $context->createPlayers(4));
        $this->publish($competition->tournament);
        $context->createBracket($competition)->assertCreated();
        $context->completeCompetitionThroughFinal($competition);

        $data = $this->payload($this->getJson($this->bracketUrl($competition->tournament, $competition)));
        $this->assertTrue($data['available']);
        $final = $this->matchBySlot($data, 'main:2:1');
        $this->assertSame(['code' => 'finished', 'label' => 'Finalizado'], $final['status']);
        $this->assertNotNull($final['winner_entry_id']);
        $this->assertNotEmpty($final['sets']);
        $this->assertArrayNotHasKey('podium', $data);
        $this->assertArrayNotHasKey('final_standings', $data);
    }

    public function test_sqlite_query_count_stays_flat_for_brackets_of_8_16_and_32(): void
    {
        $context = $this->tournamentContext();
        $measurements = [];

        foreach ([8, 16, 32] as $players) {
            $competition = $context->createKnockoutDirectCompetition();
            $context->registerPlayers($competition, $context->createPlayers($players));
            $this->publish($competition->tournament);
            $context->createBracket($competition)->assertCreated();

            Model::preventLazyLoading(true);
            DB::flushQueryLog();
            DB::enableQueryLog();

            try {
                $response = $this->getJson($this->bracketUrl($competition->tournament, $competition));
                $queries = DB::getQueryLog();
            } finally {
                DB::disableQueryLog();
                Model::preventLazyLoading(false);
            }

            $response->assertOk();
            $bytes = strlen($response->getContent());
            $matches = array_sum(array_map(
                fn (array $round): int => count($round['matches']),
                $response->json('data.rounds'),
            ));
            $measurements[$players] = ['queries' => count($queries), 'bytes' => $bytes, 'matches' => $matches];
            fwrite(STDERR, sprintf(
                "PUB005C sqlite casilleros=%d partidos=%d consultas=%d bytes=%d motor=%s\n",
                $players,
                $matches,
                count($queries),
                $bytes,
                DB::connection()->getDriverName(),
            ));
        }

        $this->assertSame('sqlite', DB::connection()->getDriverName());
        $this->assertSame($measurements[8]['queries'], $measurements[16]['queries']);
        $this->assertSame($measurements[8]['queries'], $measurements[32]['queries']);
        $this->assertGreaterThan($measurements[8]['bytes'], $measurements[16]['bytes']);
        $this->assertGreaterThan($measurements[16]['bytes'], $measurements[32]['bytes']);
    }

    private function directBracket(TournamentTestContext $context, int $players, ThirdPlaceMode $mode): Competition
    {
        $competition = $context->createKnockoutDirectCompetition();
        $competition->update(['third_place_mode' => $mode]);
        $context->registerPlayers($competition, $context->createPlayers($players));
        $this->publish($competition->tournament);
        $context->createBracket($competition)->assertCreated();

        return $competition->fresh();
    }

    /**
     * @return array<string, mixed>
     */
    private function payload(TestResponse $response): array
    {
        $response->assertOk()->assertHeader('Cache-Control', 'no-store, private');
        $body = $response->json();
        $this->assertSame(['data'], array_keys($body));
        $data = $body['data'];
        $this->assertSame(['available', 'bracket', 'participants', 'rounds', 'third_place'], array_keys($data));
        $this->assertTrue($data['available']);
        $this->assertSame(['size', 'byes_count', 'rounds_count'], array_keys($data['bracket']));
        $this->assertSame(['mode', 'match'], array_keys($data['third_place']));
        $this->assertReferences($data);
        $this->assertPrivate($response->getContent());

        return $data;
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function assertReferences(array $data): void
    {
        $matches = [];
        $previousRound = 0;

        foreach ($data['rounds'] as $round) {
            $this->assertSame(['number', 'label', 'label_source', 'matches'], array_keys($round));
            $this->assertContains($round['label_source'], ['persisted', 'derived']);
            $this->assertGreaterThan($previousRound, $round['number']);
            $previousRound = $round['number'];
            $previousMatch = 0;

            foreach ($round['matches'] as $match) {
                $this->assertGreaterThan($previousMatch, $match['match_number']);
                $previousMatch = $match['match_number'];
                $this->assertArrayNotHasKey($match['slot'], $matches);
                $matches[$match['slot']] = $match;
            }
        }

        if ($data['third_place']['match'] !== null) {
            $this->assertArrayNotHasKey($data['third_place']['match']['slot'], $matches);
            $matches[$data['third_place']['match']['slot']] = $data['third_place']['match'];
        }

        $catalog = [];

        foreach ($data['participants'] as $participant) {
            $this->assertSame(['entry_id', 'display_name', 'origin'], array_keys($participant));
            $this->assertArrayNotHasKey($participant['entry_id'], $catalog);
            $catalog[$participant['entry_id']] = true;

            if ($participant['origin'] !== null) {
                $this->assertSame(['group_name', 'position'], array_keys($participant['origin']));
            }
        }

        foreach ($matches as $match) {
            $this->assertSame([
                'slot',
                'persistence',
                'game_id',
                'purpose',
                'match_number',
                'is_bye',
                'status',
                'source_slots',
                'winner_entry_id',
                'rules',
                'sets',
                'sides',
            ], array_keys($match));
            $sources = [];

            foreach (['entry1', 'entry2'] as $sideKey) {
                $side = $match['sides'][$sideKey];
                $this->assertSame(['kind', 'entry_id', 'source_slot', 'source_role'], array_keys($side));
                $this->assertContains($side['kind'], ['confirmed', 'projected', 'unknown', 'bye']);

                if ($side['source_slot'] !== null) {
                    $sources[] = $side['source_slot'];
                    $this->assertArrayHasKey($side['source_slot'], $matches);
                }

                if ($side['entry_id'] !== null) {
                    $this->assertArrayHasKey($side['entry_id'], $catalog);
                }

                if ($side['kind'] === 'bye' || $side['kind'] === 'unknown') {
                    $this->assertNull($side['entry_id']);
                }
            }

            $this->assertSame($sources, $match['source_slots']);

            if ($match['persistence'] === 'projected') {
                $this->assertNull($match['game_id']);
                $this->assertNull($match['status']);
                $this->assertNull($match['winner_entry_id']);
                $this->assertNull($match['rules']);
                $this->assertSame([], $match['sets']);
                $this->assertFalse($match['is_bye']);
            }

            if ($match['is_bye']) {
                $this->assertSame('bye', $match['sides']['entry2']['kind']);
                $this->assertNull($match['rules']);
                $this->assertSame([], $match['sets']);
            }

            if ($match['winner_entry_id'] !== null) {
                $this->assertArrayHasKey($match['winner_entry_id'], $catalog);
            }
        }
    }

    private function assertPrivate(string $json): void
    {
        $decoded = json_decode($json, true, 512, JSON_THROW_ON_ERROR);
        $forbidden = array_intersect($this->nestedKeys($decoded), self::FORBIDDEN_KEYS);
        $this->assertSame([], array_values($forbidden));
        $this->assertStringNotContainsString('Ganador P', $json);
        $this->assertStringNotContainsString('Perdedor semifinal', $json);
        $this->assertStringNotContainsString('Llave -', $json);
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function matchBySlot(array $data, string $slot): array
    {
        foreach ($data['rounds'] as $round) {
            foreach ($round['matches'] as $match) {
                if ($match['slot'] === $slot) {
                    return $match;
                }
            }
        }

        $this->fail('No se encontró el cruce '.$slot);
    }

    /**
     * @param  array<string, mixed>  $match
     */
    private function assertProjectedUnknown(array $match): void
    {
        $this->assertSame('projected', $match['persistence']);
        $this->assertNull($match['game_id']);
        $this->assertFalse($match['is_bye']);
        $this->assertNull($match['status']);
        $this->assertNull($match['winner_entry_id']);
        $this->assertNull($match['rules']);
        $this->assertSame([], $match['sets']);
        $this->assertSame('unknown', $match['sides']['entry1']['kind']);
        $this->assertSame('unknown', $match['sides']['entry2']['kind']);
    }

    /**
     * @param  array<mixed>  $payload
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

    private function bracketUrl(Tournament $tournament, Competition $competition): string
    {
        return '/api/v1/public/tournaments/'.$tournament->public_id.'/competitions/'.$competition->id.'/bracket';
    }

    private function publish(Tournament $tournament): Tournament
    {
        $tournament->forceFill(['published_at' => now()])->save();

        return $tournament->fresh();
    }
}
