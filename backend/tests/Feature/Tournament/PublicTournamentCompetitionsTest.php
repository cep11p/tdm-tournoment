<?php

namespace Tests\Feature\Tournament;

use App\Actions\Tournament\ShowPublicTournamentAction;
use App\Enums\CompetitionEntryStatus;
use App\Enums\CompetitionFormat;
use App\Enums\CompetitionType;
use App\Enums\TournamentStatus;
use App\Models\Competition;
use App\Models\Game;
use App\Models\Group;
use App\Models\Player;
use App\Models\Tournament;
use App\Support\Competition\CompetitionStatusResolver;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

class PublicTournamentCompetitionsTest extends TestCase
{
    private const PUBLIC_KEYS = [
        'id',
        'name',
        'type',
        'status',
        'stage',
        'participants_count',
    ];

    public function test_published_tournament_lists_singles_and_doubles_in_creation_order(): void
    {
        $context = $this->tournamentContext();
        $tournament = $this->publish($this->tournament('Copa pública'));
        $doubles = $this->competition($tournament, 'Dobles libres', CompetitionType::Doubles);
        $singles = $this->competition($tournament, 'Singles primera', CompetitionType::Singles);
        $players = $context->createPlayers(4);
        $context->registerPair($doubles, $players[0], $players[1]);
        $context->registerPlayer($singles, $players[2]);
        $context->registerPlayer($singles, $players[3]);

        $response = $this->getJson($this->publicUrl($tournament));

        $response->assertOk()
            ->assertHeader('Cache-Control', 'no-store, private')
            ->assertJsonCount(2, 'data')
            ->assertJsonPath('data.0.id', $doubles->id)
            ->assertJsonPath('data.0.name', 'Dobles libres')
            ->assertJsonPath('data.0.type', 'doubles')
            ->assertJsonPath('data.0.participants_count', 1)
            ->assertJsonPath('data.0.status.code', 'upcoming')
            ->assertJsonPath('data.0.status.label', 'Próximamente')
            ->assertJsonPath('data.0.stage', null)
            ->assertJsonPath('data.1.id', $singles->id)
            ->assertJsonPath('data.1.name', 'Singles primera')
            ->assertJsonPath('data.1.type', 'singles')
            ->assertJsonPath('data.1.participants_count', 2)
            ->assertJsonPath('data.1.status.code', 'upcoming')
            ->assertJsonPath('data.1.status.label', 'Próximamente')
            ->assertJsonPath('data.1.stage', null);

        $payload = $response->json('data');

        $this->assertSame(self::PUBLIC_KEYS, array_keys($payload[0]));
        $this->assertSame(['code', 'label'], array_keys($payload[0]['status']));
        $this->assertStringNotContainsString($players[0]->first_name, $response->getContent());
        $this->assertStringNotContainsString('next_action', $response->getContent());
        $this->assertStringNotContainsString('description', $response->getContent());
        $this->assertStringNotContainsString('status_summary', $response->getContent());
        $this->assertStringNotContainsString('Sin grupos', $response->getContent());
        $this->assertStringNotContainsString('registrations_count', $response->getContent());
        $this->assertStringNotContainsString('tournament_id', $response->getContent());
    }

    public function test_published_tournament_without_public_competitions_returns_an_empty_list(): void
    {
        $tournament = $this->publish($this->tournament('Sin competencias'));

        $this->getJson($this->publicUrl($tournament))
            ->assertOk()
            ->assertHeader('Cache-Control', 'no-store, private')
            ->assertExactJson(['data' => []]);
    }

    public function test_team_competitions_and_other_tournaments_stay_out_of_the_list(): void
    {
        $context = $this->tournamentContext();
        $tournament = $this->publish($this->tournament('Anfitrión'));
        $other = $this->publish($this->tournament('Ajeno'));
        $visible = $this->competition($tournament, 'Visible', CompetitionType::Singles);
        $format = $context->createTeamTieFormat('Copa pública');
        $this->competition($tournament, 'Equipos ocultos', CompetitionType::Team, [
            'team_size' => 2,
            'team_tie_format_id' => $format->id,
        ]);
        $this->competition($other, 'De otro torneo', CompetitionType::Doubles);

        $this->getJson($this->publicUrl($tournament))
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $visible->id)
            ->assertJsonPath('data.0.name', 'Visible');
    }

    public function test_entry_count_follows_competition_entries_including_withdrawn_rows(): void
    {
        $context = $this->tournamentContext();
        $tournament = $this->publish($this->tournament('Conteo'));
        $singles = $this->competition($tournament, 'Singles', CompetitionType::Singles);
        $players = $context->createPlayers(2);
        $context->registerPlayer($singles, $players[0]);
        $withdrawn = $context->registerPlayer($singles, $players[1]);
        $withdrawn->forceFill(['status' => CompetitionEntryStatus::Withdrawn])->save();

        $this->getJson($this->publicUrl($tournament))
            ->assertOk()
            ->assertJsonPath('data.0.participants_count', 2);
    }

    public function test_direct_knockout_ready_for_bracket_stays_upcoming_with_a_knockout_stage(): void
    {
        $context = $this->tournamentContext();
        $tournament = $this->publish($this->tournament('Estados'));
        $waiting = $this->competition($tournament, 'Sin inscriptos', CompetitionType::Singles, [
            'format' => CompetitionFormat::KnockoutDirect,
        ]);
        $ready = $this->competition($tournament, 'Lista', CompetitionType::Doubles, [
            'format' => CompetitionFormat::KnockoutDirect,
        ]);
        $players = $context->createPlayers(4);
        $context->registerPair($ready, $players[0], $players[1]);
        $context->registerPair($ready, $players[2], $players[3]);

        $this->assertSame('awaiting_registrations', CompetitionStatusResolver::resolve($waiting->fresh())['code']);
        $this->assertSame('ready_for_bracket', CompetitionStatusResolver::resolve($ready->fresh())['code']);

        $response = $this->getJson($this->publicUrl($tournament));

        $response->assertOk()
            ->assertJsonPath('data.0.status', ['code' => 'upcoming', 'label' => 'Próximamente'])
            ->assertJsonPath('data.0.stage', null)
            ->assertJsonPath('data.1.status', ['code' => 'upcoming', 'label' => 'Próximamente'])
            ->assertJsonPath('data.1.stage', ['code' => 'knockout', 'label' => 'Eliminatorias'])
            ->assertJsonPath('data.1.participants_count', 2);

        $body = $response->getContent();
        $this->assertStringNotContainsString('awaiting_registrations', $body);
        $this->assertStringNotContainsString('ready_for_bracket', $body);
        $this->assertStringNotContainsString('Esperando inscriptos', $body);
        $this->assertStringNotContainsString('Lista para generar llave', $body);
        $this->assertStringNotContainsString('next_action', $body);
        $this->assertStringNotContainsString('knockout_direct', $body);
    }

    public function test_public_presentation_covers_group_knockout_and_completed_states(): void
    {
        $context = $this->tournamentContext();

        $pending = $context->createCompetition();
        $context->createGroup($pending, 'Grupo A');
        $this->assertPublicState($pending, 'upcoming', 'Próximamente', 'group_stage', 'Fase de grupos');

        $inProgress = $context->createFourQualifierGroupPhase(finishGroupGames: false);
        $this->assertPublicState($inProgress['competition'], 'in_progress', 'En curso', 'group_stage', 'Fase de grupos');

        $attention = $this->createUnresolvedTripleTie($context);
        $attention['competition']->update(['qualified_per_group' => 2]);
        $this->assertSame(
            'group_stage_attention_required',
            CompetitionStatusResolver::resolve($attention['competition']->fresh())['code'],
        );
        $response = $this->assertPublicState(
            $attention['competition'],
            'in_progress',
            'En curso',
            'group_stage',
            'Fase de grupos',
        );
        $this->assertStringNotContainsString('requiere atención', $response->getContent());
        $this->assertStringNotContainsString('Resolver desempates', $response->getContent());

        $ready = $context->createFourQualifierGroupPhase();
        $this->assertSame('ready_for_bracket', CompetitionStatusResolver::resolve($ready['competition']->fresh())['code']);
        $this->assertPublicState(
            $ready['competition'],
            'in_progress',
            'En curso',
            'awaiting_knockout',
            'Esperando eliminatorias',
        );

        $knockout = $context->createFourQualifierGroupPhase();
        $context->createBracket($knockout['competition'])->assertCreated();
        $this->assertPublicState(
            $knockout['competition'],
            'in_progress',
            'En curso',
            'knockout',
            'Eliminatorias',
        );

        $finished = $context->createFourQualifierGroupPhase();
        $context->completeCompetitionThroughFinal($finished['competition']);
        $this->assertSame('completed', CompetitionStatusResolver::resolve($finished['competition']->fresh())['code']);
        $this->assertPublicState($finished['competition'], 'completed', 'Finalizada', null, null);
    }

    public function test_not_played_is_only_an_unused_competition_inside_a_finished_tournament(): void
    {
        $context = $this->tournamentContext();
        $played = $context->createFourQualifierGroupPhase();
        $context->completeCompetitionThroughFinal($played['competition']);
        $tournament = $played['competition']->tournament;
        $unused = $this->competition($tournament, 'Sin uso', CompetitionType::Singles);
        $registered = $this->competition($tournament, 'Con inscripto', CompetitionType::Singles);
        $emptyGroup = $this->competition($tournament, 'Grupo vacío', CompetitionType::Singles);
        $ready = $this->competition($tournament, 'Lista para llave', CompetitionType::Doubles, [
            'format' => CompetitionFormat::KnockoutDirect,
        ]);
        $player = $context->createPlayers(5);
        $context->registerPlayer($registered, $player[0]);
        $context->createGroup($emptyGroup, 'Grupo A');
        $context->registerPair($ready, $player[1], $player[2]);
        $context->registerPair($ready, $player[3], $player[4]);
        $tournament->forceFill([
            'status' => TournamentStatus::Finished,
            'published_at' => now(),
        ])->save();

        $this->assertSame('no_groups', CompetitionStatusResolver::resolve($unused->fresh())['code']);
        $this->assertSame('group_stage_pending', CompetitionStatusResolver::resolve($emptyGroup->fresh())['code']);
        $this->assertSame('ready_for_bracket', CompetitionStatusResolver::resolve($ready->fresh())['code']);
        $this->assertSame('completed', CompetitionStatusResolver::resolve($played['competition']->fresh())['code']);

        $response = $this->getJson($this->publicUrl($tournament->fresh()));
        $byName = collect($response->json('data'))->keyBy('name');

        $response->assertOk();
        $this->assertSame(['code' => 'completed', 'label' => 'Finalizada'], $byName['Singles Test']['status']);
        $this->assertNull($byName['Singles Test']['stage']);
        $this->assertSame(
            ['code' => 'not_played', 'label' => 'No disputada'],
            $byName['Sin uso']['status'],
        );
        $this->assertNull($byName['Sin uso']['stage']);
        $this->assertSame(0, $byName['Sin uso']['participants_count']);
        $this->assertSame(
            ['code' => 'not_played', 'label' => 'No disputada'],
            $byName['Grupo vacío']['status'],
        );
        $this->assertNull($byName['Grupo vacío']['stage']);
        $this->assertSame(
            ['code' => 'upcoming', 'label' => 'Próximamente'],
            $byName['Con inscripto']['status'],
        );
        $this->assertNull($byName['Con inscripto']['stage']);
        $this->assertSame(1, $byName['Con inscripto']['participants_count']);
        $this->assertSame(
            ['code' => 'upcoming', 'label' => 'Próximamente'],
            $byName['Lista para llave']['status'],
        );
        $this->assertSame(
            ['code' => 'knockout', 'label' => 'Eliminatorias'],
            $byName['Lista para llave']['stage'],
        );
        $this->actingAsKeycloak(['organizer']);
        $this->getJson($context->apiUrl("competitions/{$unused->id}"))
            ->assertOk()
            ->assertJsonPath('data.status_summary.code', 'no_groups')
            ->assertJsonPath('data.status_summary.label', 'Sin grupos')
            ->assertJsonMissingPath('data.status.code');
        $this->getJson($context->apiUrl("tournaments/{$tournament->id}"))
            ->assertOk()
            ->assertJsonPath('data.status', 'finished');
    }

    public function test_pending_and_live_tournaments_do_not_use_not_played(): void
    {
        $context = $this->tournamentContext();
        $draft = $this->publish($this->tournament('Pendiente'));
        $this->competition($draft, 'Sin inscriptos', CompetitionType::Singles);
        $live = $this->publish($this->tournament('En curso'));
        $live->forceFill(['status' => TournamentStatus::InProgress])->save();
        $this->competition($live, 'Pendiente', CompetitionType::Singles);

        $this->getJson($this->publicUrl($draft))
            ->assertOk()
            ->assertJsonPath('data.0.status', ['code' => 'upcoming', 'label' => 'Próximamente'])
            ->assertJsonPath('data.0.stage', null);

        $this->getJson($this->publicUrl($live->fresh()))
            ->assertOk()
            ->assertJsonPath('data.0.status', ['code' => 'upcoming', 'label' => 'Próximamente'])
            ->assertJsonPath('data.0.stage', null);

        $this->assertNotSame('not_played', CompetitionStatusResolver::resolve(
            $context->createCompetition()->fresh(),
        )['code']);
    }

    public function test_hidden_missing_and_invalid_tournaments_share_the_same_not_found(): void
    {
        $hidden = $this->tournament('Oculto');
        $this->competition($hidden, 'No se ve', CompetitionType::Singles);
        $missing = (string) Str::uuid();

        foreach ([
            $this->publicUrl($hidden),
            '/api/v1/public/tournaments/'.$missing.'/competitions',
            '/api/v1/public/tournaments/no-es-uuid/competitions',
            '/api/v1/public/tournaments/'.$hidden->id.'/competitions',
        ] as $url) {
            $this->getJson($url)
                ->assertNotFound()
                ->assertHeader('Cache-Control', 'no-store, private')
                ->assertJsonPath('message', ShowPublicTournamentAction::UNAVAILABLE);
        }
    }

    public function test_admin_session_does_not_reveal_competitions_of_an_unpublished_tournament(): void
    {
        $this->bootstrapKeycloak();
        $tournament = $this->tournament('Solo admin');
        $this->competition($tournament, 'Privada', CompetitionType::Singles);

        $this->getJson($this->publicUrl($tournament), $this->authHeaders())
            ->assertNotFound()
            ->assertJsonPath('message', ShowPublicTournamentAction::UNAVAILABLE);
    }

    public function test_unpublish_hides_competitions_and_republish_restores_them(): void
    {
        $tournament = $this->publish($this->tournament('Intermitente'));
        $competition = $this->competition($tournament, 'Singles', CompetitionType::Singles);
        $url = $this->publicUrl($tournament);

        $this->getJson($url)->assertOk()->assertJsonPath('data.0.id', $competition->id);

        $tournament->forceFill(['published_at' => null])->save();
        $this->getJson($url)
            ->assertNotFound()
            ->assertHeader('Cache-Control', 'no-store, private')
            ->assertJsonPath('message', ShowPublicTournamentAction::UNAVAILABLE);

        $tournament->forceFill(['published_at' => now()])->save();
        $this->getJson($url)
            ->assertOk()
            ->assertJsonPath('data.0.id', $competition->id)
            ->assertJsonPath('data.0.name', 'Singles');
    }

    public function test_public_competition_route_rejects_mutations_and_has_no_global_index(): void
    {
        $tournament = $this->publish($this->tournament('Solo lectura'));
        $url = $this->publicUrl($tournament);

        $this->postJson($url, [])->assertMethodNotAllowed();
        $this->putJson($url, [])->assertMethodNotAllowed();
        $this->patchJson($url, [])->assertMethodNotAllowed();
        $this->deleteJson($url)->assertMethodNotAllowed();
        $this->getJson('/api/v1/public/competitions')->assertNotFound();
    }

    private function assertPublicState(
        Competition $competition,
        string $statusCode,
        string $statusLabel,
        ?string $stageCode,
        ?string $stageLabel,
    ): TestResponse {
        $tournament = $this->publish($competition->tournament);

        $response = $this->getJson($this->publicUrl($tournament));
        $response->assertOk()->assertJsonCount(1, 'data');

        $item = $response->json('data.0');
        $this->assertSame(self::PUBLIC_KEYS, array_keys($item));
        $this->assertSame(['code' => $statusCode, 'label' => $statusLabel], $item['status']);
        $this->assertSame(
            $stageCode === null ? null : ['code' => $stageCode, 'label' => $stageLabel],
            $item['stage'],
        );

        $body = $response->getContent();
        $this->assertStringNotContainsString('next_action', $body);
        $this->assertStringNotContainsString('status_summary', $body);
        $this->assertStringNotContainsString('has_group_stage', $body);
        $this->assertStringNotContainsString('format', $body);

        return $response;
    }

    /**
     * @return array{competition: Competition, group: Group, players: array<int, Player>}
     */
    private function createUnresolvedTripleTie(TournamentTestContext $context): array
    {
        $competition = $context->createCompetition(setsToWin: 3);
        $players = $context->createPlayers(3);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players);
        $context->generateRoundRobin($group)->assertCreated();

        $games = Game::query()->where('group_id', $group->id)->get();
        $balancedSets = [
            [11, 9],
            [11, 9],
            [9, 11],
            [11, 9],
        ];

        $this->playMatch($context, $context->findGameBetween($games, $players[0], $players[1]), $players[0], $players[1], $balancedSets);
        $this->playMatch($context, $context->findGameBetween($games, $players[1], $players[2]), $players[1], $players[2], $balancedSets);
        $this->playMatch($context, $context->findGameBetween($games, $players[2], $players[0]), $players[2], $players[0], $balancedSets);

        return [
            'competition' => $competition,
            'group' => $group,
            'players' => $players,
        ];
    }

    /**
     * @param  array<int, array{int, int}>  $sets
     */
    private function playMatch(
        TournamentTestContext $context,
        Game $game,
        Player $leftPlayer,
        Player $rightPlayer,
        array $sets,
    ): void {
        foreach ($sets as $index => [$leftScore, $rightScore]) {
            $player1IsLeft = (int) $game->singlesPlayer1Id() === $leftPlayer->id;
            $player1Score = $player1IsLeft ? $leftScore : $rightScore;
            $player2Score = $player1IsLeft ? $rightScore : $leftScore;

            $context->recordSet(
                $game,
                setNumber: $index + 1,
                player1Score: $player1Score,
                player2Score: $player2Score,
            )->assertOk();
        }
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

    private function publicUrl(Tournament $tournament): string
    {
        return '/api/v1/public/tournaments/'.$tournament->public_id.'/competitions';
    }
}
