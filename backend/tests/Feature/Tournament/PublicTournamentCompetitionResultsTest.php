<?php

namespace Tests\Feature\Tournament;

use App\Actions\Tournament\ShowPublicTournamentAction;
use App\Actions\Tournament\ShowPublicTournamentCompetitionAction;
use App\Actions\Tournament\ShowPublicTournamentResultsAction;
use App\Enums\BracketGamePurpose;
use App\Enums\CompetitionEntryStatus;
use App\Enums\CompetitionFinalStandingSource;
use App\Enums\GameStatus;
use App\Enums\GroupPlayerStatus;
use App\Enums\ThirdPlaceMode;
use App\Models\Competition;
use App\Models\CompetitionFinalStanding;
use App\Models\Game;
use App\Models\Player;
use App\Models\Tournament;
use App\Support\Competition\InconsistentPublicResults;
use App\Support\Competition\PublicCompetitionResultsProjector;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

class PublicTournamentCompetitionResultsTest extends TestCase
{
    private const KEYS = [
        'available',
        'third_place_mode',
        'participants',
        'podium',
        'standings',
    ];

    private const PODIUM_KEYS = [
        'champion_entry_id',
        'runner_up_entry_id',
        'third_place_entry_ids',
        'fourth_place_entry_id',
    ];

    private const FORBIDDEN_KEYS = [
        'player_id',
        'nickname',
        'source',
        'source_label',
        'display_name_snapshot',
        'members',
        'first_name',
        'last_name',
        'notes',
        'reason',
        'status_reason',
        'status_notes',
        'competition_entry_id',
        'group_id',
        'origin',
    ];

    public function test_hidden_competitions_stay_unavailable_with_or_without_a_token(): void
    {
        $context = $this->tournamentContext();
        $hidden = $context->createKnockoutDirectCompetition();
        $published = $this->direct($context, 2, ThirdPlaceMode::Shared);
        $foreign = $context->createKnockoutDirectCompetition();
        $team = $context->createTeamCompetition();
        $this->publish($team->tournament);

        foreach ([
            '/api/v1/public/tournaments/'.Str::uuid().'/competitions/'.$published->id.'/results',
            '/api/v1/public/tournaments/no-es-uuid/competitions/'.$published->id.'/results',
            $this->resultsUrl($hidden->tournament, $hidden),
        ] as $url) {
            $this->getJson($url)
                ->assertNotFound()
                ->assertHeader('Cache-Control', 'no-store, private')
                ->assertJsonPath('message', ShowPublicTournamentAction::UNAVAILABLE);
            $this->getJson($url, $this->authHeaders())
                ->assertNotFound()
                ->assertJsonPath('message', ShowPublicTournamentAction::UNAVAILABLE);
        }

        foreach ([
            $this->resultsUrl($published->tournament, $foreign),
            $this->resultsUrl($published->tournament, $team),
            $this->resultsUrl($published->tournament, 0),
            '/api/v1/public/tournaments/'.$published->tournament->public_id.'/competitions/01/results',
            '/api/v1/public/tournaments/'.$published->tournament->public_id.'/competitions/abc/results',
        ] as $url) {
            $this->getJson($url)
                ->assertNotFound()
                ->assertHeader('Cache-Control', 'no-store, private')
                ->assertJsonPath('message', ShowPublicTournamentCompetitionAction::UNAVAILABLE);
        }
    }

    public function test_results_route_is_read_only_and_the_admin_standings_stay_protected(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->finishDirect($context, 2, ThirdPlaceMode::Shared);
        $url = $this->resultsUrl($competition->tournament, $competition);

        $this->getJson($url)->assertOk()->assertHeader('Cache-Control', 'no-store, private');
        $this->postJson($url, [])->assertMethodNotAllowed();
        $this->putJson($url, [])->assertMethodNotAllowed();
        $this->patchJson($url, [])->assertMethodNotAllowed();
        $this->deleteJson($url)->assertMethodNotAllowed();

        $this->getJson('/api/v1/competitions/'.$competition->id.'/final-standings')
            ->assertUnauthorized();

        $route = app('router')->getRoutes()->getByName('public.tournaments.competitions.results');
        $middleware = implode("\n", app('router')->gatherRouteMiddleware($route));
        $this->assertStringNotContainsString('auth.keycloak', $middleware);
        $this->assertTrue(
            str_contains($middleware, 'throttle:120,1')
            || str_contains($middleware, 'ThrottleRequests:120,1'),
        );
    }

    public function test_unfinished_competition_returns_the_empty_contract_and_writes_nothing(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->direct($context, 4, ThirdPlaceMode::Playoff);
        $bracket = $competition->brackets()->firstOrFail();

        foreach ($context->bracketGamesForRound($bracket, 1) as $game) {
            $context->finishGame($game, $game->singlesPlayer1())->assertOk();
        }

        $this->assertSame(0, $this->standingCount($competition));
        $before = $this->standingCount($competition);
        $data = $this->unavailablePayload($this->getJson($this->resultsUrl($competition->tournament, $competition)));
        $this->assertFalse($data['available']);
        $this->assertSame($before, $this->standingCount($competition));

        $context->generateBracketNextRound($bracket)->assertCreated();
        $final = $context->bracketGamesForRound($bracket->fresh(), 2)->sole();
        $context->finishGame($final, $final->singlesPlayer1())->assertOk();

        $this->assertSame(0, $this->standingCount($competition));
        $pending = $this->unavailablePayload($this->getJson($this->resultsUrl($competition->tournament, $competition)));
        $this->assertFalse($pending['available']);
        $this->assertSame(0, $this->standingCount($competition));
    }

    public function test_shared_podium_uses_the_two_persisted_semifinal_losers(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->finishDirect($context, 4, ThirdPlaceMode::Shared);
        $data = $this->payload($this->getJson($this->resultsUrl($competition->tournament, $competition)));

        $this->assertSame('shared', $data['third_place_mode']['code']);
        $this->assertSame('Compartido', $data['third_place_mode']['label']);
        $this->assertNull($data['podium']['fourth_place_entry_id']);
        $this->assertCount(2, $data['podium']['third_place_entry_ids']);
        $this->assertOfficialRows($competition, $data);
        $this->assertPodiumRows($competition, $data, CompetitionFinalStandingSource::Semifinal, 3, 4);
    }

    public function test_playoff_podium_uses_the_individual_third_and_fourth(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->finishDirect($context, 4, ThirdPlaceMode::Playoff, finishThirdPlace: true);
        $data = $this->payload($this->getJson($this->resultsUrl($competition->tournament, $competition)));

        $this->assertSame('playoff', $data['third_place_mode']['code']);
        $this->assertCount(1, $data['podium']['third_place_entry_ids']);
        $this->assertNotNull($data['podium']['fourth_place_entry_id']);
        $this->assertOfficialRows($competition, $data);
        $this->assertPodiumRows($competition, $data, CompetitionFinalStandingSource::ThirdPlacePlayoff, 3, 3);
        $fourth = $this->standing($competition, (int) $data['podium']['fourth_place_entry_id']);
        $this->assertSame(CompetitionFinalStandingSource::ThirdPlacePlayoff, $fourth->source);
        $this->assertSame(4, (int) $fourth->position);
        $this->assertSame(4, (int) $fourth->position_range_end);
    }

    public function test_none_keeps_the_podium_without_a_third_and_preserves_the_band(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->finishDirect($context, 4, ThirdPlaceMode::None);
        $data = $this->payload($this->getJson($this->resultsUrl($competition->tournament, $competition)));

        $this->assertSame('none', $data['third_place_mode']['code']);
        $this->assertSame('Sin tercer puesto', $data['third_place_mode']['label']);
        $this->assertSame([], $data['podium']['third_place_entry_ids']);
        $this->assertNull($data['podium']['fourth_place_entry_id']);

        $band = array_values(array_filter(
            $data['standings'],
            fn (array $row): bool => $row['position'] === 3,
        ));
        $this->assertCount(2, $band);
        foreach ($band as $row) {
            $this->assertSame(4, $row['position_range_end']);
            $this->assertTrue($row['tied']);
        }
        $this->assertOfficialRows($competition, $data);
    }

    public function test_two_and_three_player_draws_do_not_invent_a_third_place(): void
    {
        $context = $this->tournamentContext();

        foreach ([ThirdPlaceMode::Shared, ThirdPlaceMode::Playoff, ThirdPlaceMode::None] as $mode) {
            $competition = $this->finishDirect($context, 2, $mode);
            $data = $this->payload($this->getJson($this->resultsUrl($competition->tournament, $competition)));
            $this->assertSame($mode->value, $data['third_place_mode']['code']);
            $this->assertSame([], $data['podium']['third_place_entry_ids']);
            $this->assertNull($data['podium']['fourth_place_entry_id']);
            $this->assertCount(2, $data['standings']);
            $this->assertSame([1, 2], array_column($data['standings'], 'position'));
        }

        foreach ([ThirdPlaceMode::Shared, ThirdPlaceMode::Playoff] as $mode) {
            $competition = $this->finishDirect($context, 3, $mode);
            $data = $this->payload($this->getJson($this->resultsUrl($competition->tournament, $competition)));
            $band = array_values(array_filter(
                $data['standings'],
                fn (array $row): bool => $row['position'] === 3 && $row['position_range_end'] === 4,
            ));
            $this->assertCount(1, $band);
            $this->assertTrue($band[0]['tied']);
            $this->assertSame([], $data['podium']['third_place_entry_ids']);
            $this->assertNull($data['podium']['fourth_place_entry_id']);
            $this->assertSame(
                CompetitionFinalStandingSource::Semifinal,
                $this->standing($competition, $band[0]['entry_id'])->source,
            );
        }
    }

    public function test_group_third_place_stays_in_the_classification_and_out_of_the_podium(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $competition->update(['third_place_mode' => ThirdPlaceMode::Shared]);
        $players = $context->createPlayers(4);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players, 'Grupo A');
        $context->generateRoundRobin($group)->assertCreated();
        $this->finishGroupInRankOrder($context, $group->id, $players);
        $this->publish($competition->tournament);
        $context->createBracket($competition)->assertCreated();
        $context->completeCompetitionThroughFinal($competition);

        $data = $this->payload($this->getJson($this->resultsUrl($competition->tournament, $competition)));
        $groupThirdId = (int) $competition->finalStandings()
            ->where('source', CompetitionFinalStandingSource::GroupStage)
            ->where('position', 3)
            ->where('position_range_end', 3)
            ->value('competition_entry_id');

        $this->assertNotSame(0, $groupThirdId);
        $this->assertNotContains($groupThirdId, $data['podium']['third_place_entry_ids']);
        $this->assertSame([], $data['podium']['third_place_entry_ids']);
        $this->assertNull($data['podium']['fourth_place_entry_id']);
        $published = $this->publishedRow($data, $groupThirdId);
        $this->assertSame(3, $published['position']);
        $this->assertSame(3, $published['position_range_end']);
        $this->assertFalse($published['tied']);
        $this->assertStringNotContainsString('group_stage', $this->getJson($this->resultsUrl($competition->tournament, $competition))->getContent());
    }

    public function test_group_bands_not_in_draw_withdrawal_and_disqualification_keep_persisted_ranges(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(10);
        $context->registerPlayers($competition, array_slice($players, 0, 8));
        $groupA = $context->createGroupWithPlayers($competition, array_slice($players, 0, 4), 'Grupo A');
        $groupB = $context->createGroupWithPlayers($competition, array_slice($players, 4, 4), 'Grupo B');
        $context->generateRoundRobin($groupA)->assertCreated();
        $context->generateRoundRobin($groupB)->assertCreated();

        $disqualified = $players[3];
        $this->withHeaders($this->authHeaders(['organizer']));
        $this->postJson($context->apiUrl("groups/{$groupA->id}/player-status"), [
            'player_id' => $disqualified->id,
            'status' => GroupPlayerStatus::Disqualified->value,
            'reason' => 'organizer_decision',
            'notes' => 'Conducta que no se publica',
        ])->assertCreated();

        $this->finishGroupInRankOrder($context, $groupA->id, array_slice($players, 0, 3));
        $this->finishGroupInRankOrder($context, $groupB->id, array_slice($players, 4, 4));

        $activeOut = $context->registerPlayer($competition, $players[8]);
        $withdrawnOut = $context->registerPlayer($competition, $players[9]);
        $withdrawnOut->update(['status' => CompetitionEntryStatus::Withdrawn]);

        $context->createBracket($competition)->assertCreated();
        $context->completeCompetitionThroughFinal($competition);
        $this->publish($competition->tournament);

        $response = $this->getJson($this->resultsUrl($competition->tournament, $competition));
        $data = $this->payload($response);
        $this->assertOfficialRows($competition, $data);
        $this->assertSame(
            $competition->entries()->count(),
            count($data['standings']),
        );

        $body = $response->getContent();
        $this->assertStringNotContainsString('Conducta que no se publica', $body);
        $this->assertStringNotContainsString('organizer_decision', $body);
        $this->assertStringNotContainsString('not_in_draw', $body);
        $this->assertStringNotContainsString('group_stage', $body);
        $this->assertStringNotContainsString('disqualified', $body);
        $this->assertStringNotContainsString('withdrawn', $body);

        $disqualifiedId = $context->entryIdFor($competition, $disqualified);
        $this->assertSame(
            CompetitionFinalStandingSource::GroupStage,
            $this->standing($competition, $disqualifiedId)->source,
        );
        $this->assertArrayHasKey($disqualifiedId, $this->rowsByEntry($data));
        $this->assertArrayHasKey($activeOut->id, $this->rowsByEntry($data));
        $this->assertArrayHasKey($withdrawnOut->id, $this->rowsByEntry($data));
        $this->assertSame(
            CompetitionFinalStandingSource::NotInDraw,
            $this->standing($competition, $activeOut->id)->source,
        );
        $this->assertSame(
            CompetitionFinalStandingSource::NotInDraw,
            $this->standing($competition, $withdrawnOut->id)->source,
        );

        $ranges = array_map(
            fn (array $row): string => $row['position'].'-'.$row['position_range_end'],
            $data['standings'],
        );
        $this->assertContains('5-6', $ranges);
        $this->assertContains('7-8', $ranges);
        $this->assertContains('9-10', $ranges);
    }

    public function test_doubles_publish_member_order_and_follow_a_rename(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createDoublesKnockoutDirectCompetition();
        $players = $context->createPlayers(4);
        $players[0]->update(['first_name' => 'Ana', 'last_name' => 'Lopez', 'nickname' => 'AnitaSecreta']);
        $players[1]->update(['first_name' => 'Bruno', 'last_name' => 'Diaz']);
        $players[2]->update(['first_name' => 'Carla', 'last_name' => 'Ruiz']);
        $players[3]->update(['first_name' => 'Diego', 'last_name' => 'Sosa']);
        $pairs = $context->registerPairs($competition, [
            [$players[0], $players[1]],
            [$players[2], $players[3]],
        ]);
        $this->publish($competition->tournament);
        $context->createBracket($competition)->assertCreated();
        $context->completeDoublesCompetitionThroughFinal($competition);

        $url = $this->resultsUrl($competition->tournament, $competition);
        $data = $this->payload($this->getJson($url));
        $pair = $this->participant($data, (int) $pairs[0]->id);
        $this->assertSame('Ana Lopez / Bruno Diaz', $pair['display_name']);
        $this->assertStringNotContainsString('AnitaSecreta', json_encode($data));
        $this->assertCount(2, $data['standings']);
        $this->assertSame([], $data['podium']['third_place_entry_ids']);

        $members = $pairs[0]->members()->orderBy('member_order')->get();
        $members[0]->update(['member_order' => 9]);
        $members[1]->update(['member_order' => 1]);
        $members[0]->update(['member_order' => 2]);

        $reordered = $this->payload($this->getJson($url));
        $this->assertSame('Bruno Diaz / Ana Lopez', $this->participant($reordered, (int) $pairs[0]->id)['display_name']);

        $players[0]->update(['first_name' => 'Renombrada']);
        $renamed = $this->payload($this->getJson($url));
        $this->assertSame('Bruno Diaz / Renombrada Lopez', $this->participant($renamed, (int) $pairs[0]->id)['display_name']);

        $this->withHeaders($this->authHeaders(['organizer']));
        $admin = $this->getJson('/api/v1/competitions/'.$competition->id.'/final-standings')->assertOk()->json('data');
        $snapshot = collect($admin)->firstWhere('competition_entry_id', (int) $pairs[0]->id);
        $this->assertSame('Ana Lopez / Bruno Diaz', $snapshot['display_name']);
    }

    public function test_final_and_third_place_corrections_are_visible_on_the_next_read_without_writes(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->finishDirect($context, 2, ThirdPlaceMode::Shared);
        $url = $this->resultsUrl($competition->tournament, $competition);
        $before = $this->payload($this->getJson($url));
        $final = $competition->games()->where('round', 'Final')->firstOrFail();
        $player1Won = (int) $final->winner_entry_id === (int) $final->entry1_id;

        $context->correctResult($final, 'Corrección de la Final', [
            $player1Won
                ? ['player1_score' => 0, 'player2_score' => 11]
                : ['player1_score' => 11, 'player2_score' => 0],
        ])->assertOk();

        $after = $this->readWithoutWrites($competition);
        $this->assertSame($before['podium']['champion_entry_id'], $after['podium']['runner_up_entry_id']);
        $this->assertSame($before['podium']['runner_up_entry_id'], $after['podium']['champion_entry_id']);

        $playoff = $this->finishDirect($context, 4, ThirdPlaceMode::Playoff, finishThirdPlace: true);
        $playoffUrl = $this->resultsUrl($playoff->tournament, $playoff);
        $places = $this->payload($this->getJson($playoffUrl));
        $thirdPlace = Game::query()
            ->where('competition_id', $playoff->id)
            ->where('bracket_purpose', BracketGamePurpose::ThirdPlace)
            ->firstOrFail();
        $thirdWonOnEntry1 = (int) $thirdPlace->winner_entry_id === (int) $thirdPlace->entry1_id;

        $context->correctResult($thirdPlace, 'Corrección del tercer puesto', [
            $thirdWonOnEntry1
                ? ['player1_score' => 0, 'player2_score' => 11]
                : ['player1_score' => 11, 'player2_score' => 0],
        ])->assertOk();

        $swapped = $this->readWithoutWrites($playoff);
        $this->assertSame($places['podium']['third_place_entry_ids'], [$swapped['podium']['fourth_place_entry_id']]);
        $this->assertSame(
            [$places['podium']['fourth_place_entry_id']],
            $swapped['podium']['third_place_entry_ids'],
        );
    }

    public function test_completed_competition_without_rows_is_a_server_error_and_is_not_regenerated(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->finishDirect($context, 4, ThirdPlaceMode::Shared);
        CompetitionFinalStanding::query()->where('competition_id', $competition->id)->delete();

        $reasons = $this->recordErrorReasons();
        $response = $this->getJson($this->resultsUrl($competition->tournament, $competition));
        $response->assertStatus(500)
            ->assertHeader('Cache-Control', 'no-store, private')
            ->assertExactJson([
                'message' => ShowPublicTournamentResultsAction::INCONSISTENT,
            ]);
        $this->assertStringNotContainsString('sin_filas', $response->getContent());
        $this->assertSame(0, $this->standingCount($competition));
        $this->assertContains('sin_filas', $reasons->getArrayCopy());
    }

    public function test_a_deleted_official_row_is_not_rebuilt_by_the_read(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->finishDirect($context, 8, ThirdPlaceMode::Shared);
        $row = $competition->finalStandings()->where('position', 5)->firstOrFail();
        $row->delete();
        $remaining = $this->standingCount($competition);

        $reasons = $this->recordErrorReasons();
        $this->getJson($this->resultsUrl($competition->tournament, $competition))
            ->assertStatus(500)
            ->assertExactJson([
                'message' => ShowPublicTournamentResultsAction::INCONSISTENT,
            ]);
        $this->assertSame($remaining, $this->standingCount($competition));
        $this->assertNull(CompetitionFinalStanding::query()->find($row->id));
        $this->assertContains('cobertura', $reasons->getArrayCopy());
    }

    public function test_an_entry_without_its_official_row_is_a_coverage_error_and_is_not_rebuilt(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->finishDirect($context, 4, ThirdPlaceMode::Shared);
        $before = $this->standingCount($competition);
        [$late] = $context->createPlayers(1);
        $lateEntry = $context->attachSinglesEntry($competition, $late);

        $reasons = $this->recordErrorReasons();
        $this->getJson($this->resultsUrl($competition->tournament, $competition))
            ->assertStatus(500)
            ->assertHeader('Cache-Control', 'no-store, private')
            ->assertExactJson([
                'message' => ShowPublicTournamentResultsAction::INCONSISTENT,
            ]);
        $this->assertSame($before, $this->standingCount($competition));
        $this->assertFalse($competition->finalStandings()->where('competition_entry_id', $lateEntry->id)->exists());
        $this->assertContains('cobertura', $reasons->getArrayCopy());
    }

    public function test_a_broken_playoff_pair_is_rejected_without_rewriting_it(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->finishDirect($context, 4, ThirdPlaceMode::Playoff, finishThirdPlace: true);
        $fourth = $competition->finalStandings()->where('position', 4)->firstOrFail();
        $fourth->update([
            'source' => CompetitionFinalStandingSource::Semifinal,
            'position' => 3,
            'position_range_end' => 4,
        ]);

        $reasons = $this->recordErrorReasons();
        $this->getJson($this->resultsUrl($competition->tournament, $competition))
            ->assertStatus(500)
            ->assertJsonPath('message', ShowPublicTournamentResultsAction::INCONSISTENT);
        $fourth->refresh();
        $this->assertSame(CompetitionFinalStandingSource::Semifinal, $fourth->source);
        $this->assertSame(3, (int) $fourth->position);
        $this->assertContains('tercer_puesto_incompleto', $reasons->getArrayCopy());
    }

    public function test_projector_rejects_a_row_pointing_at_another_competition(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $other = $context->createKnockoutDirectCompetition();
        $entry = $context->registerPlayer($other, $context->createPlayers(1)[0]);
        $standing = new CompetitionFinalStanding([
            'competition_id' => $competition->id,
            'competition_entry_id' => $entry->id,
            'position' => 1,
            'position_range_end' => 1,
            'source' => CompetitionFinalStandingSource::Final,
        ]);
        $standing->setRelation('entry', $entry);

        try {
            app(PublicCompetitionResultsProjector::class)->project($competition, collect([$standing]));
            $this->fail('La fila ajena no debe proyectarse.');
        } catch (InconsistentPublicResults $exception) {
            $this->assertSame('inscripcion_ausente', $exception->getMessage());
        }
    }

    public function test_sqlite_query_count_stays_flat_for_8_16_32_and_doubles(): void
    {
        $context = $this->tournamentContext();
        $measurements = [];

        foreach ([8, 16, 32] as $players) {
            $competition = $this->finishDirect($context, $players, ThirdPlaceMode::Shared);
            $measurements[$players] = $this->measure($competition);
            $this->assertBand($measurements[$players]['body'], $this->bandFor($players));
        }

        $doubles = $context->createDoublesKnockoutDirectCompetition();
        $doubles->update(['third_place_mode' => ThirdPlaceMode::Shared]);
        $context->registerPairs($doubles, array_chunk($context->createPlayers(8), 2));
        $this->publish($doubles->tournament);
        $context->createBracket($doubles)->assertCreated();
        $context->completeDoublesCompetitionThroughFinal($doubles);
        $measurements['doubles'] = $this->measure($doubles->fresh());

        $this->assertSame('sqlite', DB::connection()->getDriverName());
        $this->assertSame($measurements[8]['queries'], $measurements[16]['queries']);
        $this->assertSame($measurements[8]['queries'], $measurements[32]['queries']);
        $this->assertSame($measurements[8]['queries'], $measurements['doubles']['queries']);
        $this->assertSame(1, $measurements[8]['buckets']['standings']);
        $this->assertSame(1, $measurements[8]['buckets']['entries']);
        $this->assertSame(1, $measurements[8]['buckets']['members']);
        $this->assertSame(1, $measurements[8]['buckets']['players']);
        $this->assertSame($measurements[8]['buckets'], $measurements[32]['buckets']);
        $this->assertSame($measurements[8]['buckets'], $measurements['doubles']['buckets']);
        $this->assertGreaterThan($measurements[8]['bytes'], $measurements[16]['bytes']);
        $this->assertGreaterThan($measurements[16]['bytes'], $measurements[32]['bytes']);

        fwrite(STDERR, sprintf(
            "PUB005G sqlite consultas=%d resultados=%s acceso=%d motor=%s\n",
            $measurements[8]['queries'],
            json_encode($measurements[8]['buckets']),
            $measurements[8]['queries'] - array_sum($measurements[8]['buckets']),
            DB::connection()->getDriverName(),
        ));
    }

    private function direct(TournamentTestContext $context, int $players, ThirdPlaceMode $mode): Competition
    {
        $competition = $context->createKnockoutDirectCompetition();
        $competition->update(['third_place_mode' => $mode]);
        $context->registerPlayers($competition, $context->createPlayers($players));
        $this->publish($competition->tournament);
        $context->createBracket($competition)->assertCreated();

        return $competition->fresh();
    }

    private function finishDirect(
        TournamentTestContext $context,
        int $players,
        ThirdPlaceMode $mode,
        bool $finishThirdPlace = false,
    ): Competition {
        $competition = $this->direct($context, $players, $mode);
        $context->completeCompetitionThroughFinal($competition);

        if ($finishThirdPlace) {
            $thirdPlace = Game::query()
                ->where('competition_id', $competition->id)
                ->where('bracket_purpose', BracketGamePurpose::ThirdPlace)
                ->firstOrFail();
            $context->finishGame($thirdPlace, $thirdPlace->singlesPlayer1())->assertOk();
        }

        return $competition->fresh();
    }

    /**
     * @param  array<int, Player>  $playersInRankOrder
     */
    private function finishGroupInRankOrder(TournamentTestContext $context, int $groupId, array $playersInRankOrder): void
    {
        $games = Game::query()->where('group_id', $groupId)->get();

        for ($index = 0; $index < count($playersInRankOrder); $index++) {
            for ($pairIndex = $index + 1; $pairIndex < count($playersInRankOrder); $pairIndex++) {
                $game = $context->findGameBetween(
                    $games,
                    $playersInRankOrder[$index],
                    $playersInRankOrder[$pairIndex],
                );

                if ($game->status === GameStatus::Finished) {
                    continue;
                }

                $context->finishGame($game, $playersInRankOrder[$index])->assertOk();
            }
        }
    }

    private function publish(Tournament $tournament): void
    {
        $tournament->forceFill(['published_at' => now()])->save();
    }

    private function resultsUrl(Tournament $tournament, Competition|int $competition): string
    {
        $competitionId = $competition instanceof Competition ? $competition->id : $competition;

        return '/api/v1/public/tournaments/'.$tournament->public_id.'/competitions/'.$competitionId.'/results';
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
        $this->assertSame(self::KEYS, array_keys($data));
        $this->assertTrue($data['available']);
        $this->assertSame(['code', 'label'], array_keys($data['third_place_mode']));
        $this->assertSame(self::PODIUM_KEYS, array_keys($data['podium']));
        $this->assertForbidden($data);

        return $data;
    }

    /**
     * @return array<string, mixed>
     */
    private function unavailablePayload(TestResponse $response): array
    {
        $response->assertOk()->assertHeader('Cache-Control', 'no-store, private');
        $data = $response->json('data');
        $this->assertSame(self::KEYS, array_keys($data));
        $this->assertFalse($data['available']);
        $this->assertNull($data['third_place_mode']);
        $this->assertSame([], $data['participants']);
        $this->assertNull($data['podium']);
        $this->assertSame([], $data['standings']);

        return $data;
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function assertOfficialRows(Competition $competition, array $data): void
    {
        $stored = $competition->finalStandings()->get()->keyBy(
            fn (CompetitionFinalStanding $standing): int => (int) $standing->competition_entry_id,
        );
        $this->assertCount($stored->count(), $data['standings']);
        $this->assertCount($stored->count(), $data['participants']);
        $participantIds = array_column($data['participants'], 'entry_id');
        $this->assertSame($participantIds, collect($participantIds)->sort()->values()->all());

        $previousPosition = 0;

        foreach ($data['standings'] as $index => $row) {
            $standing = $stored->get($row['entry_id']);
            $this->assertNotNull($standing);
            $this->assertSame((int) $standing->position, $row['position']);
            $this->assertSame((int) $standing->position_range_end, $row['position_range_end']);
            $this->assertSame($row['position'] !== $row['position_range_end'], $row['tied']);
            $this->assertContains($row['entry_id'], $participantIds);
            $this->assertGreaterThanOrEqual($previousPosition, $row['position']);

            if ($index > 0 && $data['standings'][$index - 1]['position'] === $row['position']) {
                $previousName = $this->participant($data, $data['standings'][$index - 1]['entry_id'])['display_name'];
                $name = $this->participant($data, $row['entry_id'])['display_name'];
                $this->assertLessThanOrEqual(0, [
                    mb_strtolower($previousName),
                    $data['standings'][$index - 1]['entry_id'],
                ] <=> [
                    mb_strtolower($name),
                    $row['entry_id'],
                ]);
            }

            $previousPosition = $row['position'];
        }

        foreach ([
            $data['podium']['champion_entry_id'],
            $data['podium']['runner_up_entry_id'],
            $data['podium']['fourth_place_entry_id'],
            ...$data['podium']['third_place_entry_ids'],
        ] as $entryId) {
            if ($entryId !== null) {
                $this->assertContains($entryId, $participantIds);
            }
        }
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function assertPodiumRows(
        Competition $competition,
        array $data,
        CompetitionFinalStandingSource $source,
        int $position,
        int $rangeEnd,
    ): void {
        $ids = $competition->finalStandings()
            ->where('source', $source)
            ->where('position', $position)
            ->where('position_range_end', $rangeEnd)
            ->orderBy('competition_entry_id')
            ->pluck('competition_entry_id')
            ->map(fn ($id): int => (int) $id)
            ->all();
        $published = $data['podium']['third_place_entry_ids'];
        sort($ids);
        $sortedPublished = $published;
        sort($sortedPublished);
        $this->assertSame($ids, $sortedPublished);

        $champion = $this->standing($competition, (int) $data['podium']['champion_entry_id']);
        $runnerUp = $this->standing($competition, (int) $data['podium']['runner_up_entry_id']);
        $this->assertSame(CompetitionFinalStandingSource::Final, $champion->source);
        $this->assertSame(1, (int) $champion->position);
        $this->assertSame(1, (int) $champion->position_range_end);
        $this->assertSame(CompetitionFinalStandingSource::Final, $runnerUp->source);
        $this->assertSame(2, (int) $runnerUp->position);
        $this->assertSame(2, (int) $runnerUp->position_range_end);
    }

    private function standing(Competition $competition, int $entryId): CompetitionFinalStanding
    {
        return $competition->finalStandings()->where('competition_entry_id', $entryId)->firstOrFail();
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function publishedRow(array $data, int $entryId): array
    {
        foreach ($data['standings'] as $row) {
            if ($row['entry_id'] === $entryId) {
                return $row;
            }
        }

        $this->fail('Falta la fila '.$entryId);

        return [];
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<int, array<string, mixed>>
     */
    private function rowsByEntry(array $data): array
    {
        $rows = [];

        foreach ($data['standings'] as $row) {
            $rows[$row['entry_id']] = $row;
        }

        return $rows;
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array{entry_id: int, display_name: string}
     */
    private function participant(array $data, int $entryId): array
    {
        foreach ($data['participants'] as $participant) {
            if ($participant['entry_id'] === $entryId) {
                return $participant;
            }
        }

        $this->fail('Falta el participante '.$entryId);

        return ['entry_id' => $entryId, 'display_name' => ''];
    }

    /**
     * @param  array<string, mixed>  $value
     */
    private function assertForbidden(array $value): void
    {
        foreach ($value as $key => $item) {
            $this->assertNotContains($key, self::FORBIDDEN_KEYS);
            if (is_array($item)) {
                $this->assertForbidden($item);
            }
        }
    }

    /**
     * @return array<string, mixed>
     */
    private function readWithoutWrites(Competition $competition): array
    {
        $stamps = $competition->finalStandings()->pluck('updated_at', 'id')->all();
        Model::preventLazyLoading(true);
        DB::flushQueryLog();
        DB::enableQueryLog();

        try {
            $data = $this->payload($this->getJson($this->resultsUrl($competition->tournament, $competition)));
            $queries = DB::getQueryLog();
        } finally {
            DB::disableQueryLog();
            Model::preventLazyLoading(false);
        }

        foreach ($queries as $query) {
            $this->assertMatchesRegularExpression('/^\s*select\b/i', $query['query']);
        }

        $format = fn ($stamps): array => collect($stamps)
            ->map(fn ($stamp): ?string => $stamp?->toISOString())
            ->all();
        $this->assertSame($format($stamps), $format(
            $competition->finalStandings()->pluck('updated_at', 'id')->all(),
        ));

        return $data;
    }

    private function recordErrorReasons(): \ArrayObject
    {
        $reasons = new \ArrayObject;
        Log::listen(function ($event) use ($reasons): void {
            $reasons->append($event->context['reason'] ?? null);
        });

        return $reasons;
    }

    private function standingCount(Competition $competition): int
    {
        return CompetitionFinalStanding::query()->where('competition_id', $competition->id)->count();
    }

    /**
     * @return array{queries: int, bytes: int, buckets: array<string, int>, body: array<string, mixed>}
     */
    private function measure(Competition $competition): array
    {
        $url = $this->resultsUrl($competition->tournament, $competition);
        Model::preventLazyLoading(true);
        DB::flushQueryLog();
        DB::enableQueryLog();

        try {
            $response = $this->getJson($url);
            $queries = DB::getQueryLog();
        } finally {
            DB::disableQueryLog();
            Model::preventLazyLoading(false);
        }

        $body = $this->payload($response);
        $buckets = ['standings' => 0, 'entries' => 0, 'members' => 0, 'players' => 0];

        foreach ($queries as $query) {
            $sql = strtolower($query['query']);
            $bucket = match (true) {
                str_contains($sql, 'from "competition_final_standings"') => 'standings',
                str_contains($sql, 'from "competition_entry_members"') => 'members',
                str_contains($sql, 'from "players"') => 'players',
                str_contains($sql, 'from "competition_entries" where "competition_entries"."id" in') => 'entries',
                default => null,
            };

            if ($bucket !== null) {
                $buckets[$bucket]++;
            }
        }

        return [
            'queries' => count($queries),
            'bytes' => strlen($response->getContent()),
            'buckets' => $buckets,
            'body' => $body,
        ];
    }

    /**
     * @return array{0: int, 1: int}
     */
    private function bandFor(int $players): array
    {
        return match ($players) {
            8 => [5, 8],
            16 => [9, 16],
            32 => [17, 32],
            default => $this->fail('Tamaño no medido'),
        };
    }

    /**
     * @param  array<string, mixed>  $data
     * @param  array{0: int, 1: int}  $band
     */
    private function assertBand(array $data, array $band): void
    {
        $rows = array_values(array_filter(
            $data['standings'],
            fn (array $row): bool => $row['position'] === $band[0],
        ));
        $this->assertNotEmpty($rows);

        foreach ($rows as $row) {
            $this->assertSame($band[1], $row['position_range_end']);
            $this->assertTrue($row['tied']);
        }
    }
}
