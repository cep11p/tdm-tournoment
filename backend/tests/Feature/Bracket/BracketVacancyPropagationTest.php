<?php

namespace Tests\Feature\Bracket;

use App\Enums\AuditAction;
use App\Enums\CompetitionFinalStandingSource;
use App\Enums\GameStatus;
use App\Enums\TeamTieModality;
use App\Enums\TeamTieStatus;
use App\Enums\ThirdPlaceMode;
use App\Enums\TournamentStatus;
use App\Models\Bracket;
use App\Models\BracketEmptyMatch;
use App\Models\BracketEntryOrigin;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\CompetitionEntryMember;
use App\Models\CompetitionFinalStanding;
use App\Models\Game;
use App\Models\GameSet;
use App\Models\Group;
use App\Models\Ranking;
use App\Models\RankingTransaction;
use App\Models\TeamTie;
use App\Models\TeamTieGame;
use App\Support\Competition\CompetitionStatusResolver;
use App\Support\Group\GroupStandingsResolver;
use Database\Seeders\RankingSeeder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Event;
use RuntimeException;
use Spatie\Activitylog\Models\Activity;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

/**
 * Etapa 2B.2c: propagación de vacantes entre rondas. Cada posición de la ronda
 * siguiente sale de sus dos orígenes (2d-1 y 2d): dos ganadores → partido,
 * un ganador → BYE (presente en el lado 1), ningún ganador → cruce vacío.
 */
class BracketVacancyPropagationTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    private const BYE_CORRECTION_MESSAGE = 'No se puede corregir el resultado porque cambiaría el ganador que ya avanzó por BYE a la ronda siguiente. La llave todavía no admite propagar esa corrección.';

    private const FINAL_WITHOUT_RIVAL_MESSAGE = 'No se puede generar el cuadro eliminatorio: los cupos vacantes dejan una mitad completa de la llave sin participantes y la final quedaría con un solo participante. La llave todavía no admite una final sin rival.';

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    // A. Dos cruces vacíos en cuartos: competencia completa por API ---------

    public function test_two_empty_quarterfinals_complete_the_competition_through_byes(): void
    {
        $this->seed(RankingSeeder::class);
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['A' => 3, 'D' => 3]);
        [$b1, $b2, $b3] = $groups['B'];
        [$c1, $c2, $c3] = $groups['C'];
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $bracket = $this->bracket($competition);
        Activity::query()->delete();

        $this->playRoundViaApi($context, $bracket, 1);
        $context->generateBracketNextRound($bracket)->assertCreated();

        // Semifinales: dos BYE, cada uno en el lado 1.
        $this->assertRound($bracket, 2, [
            1 => ['bye', $b1->id, null],
            2 => ['bye', $c1->id, null],
        ]);
        $this->assertByesAreClean($bracket, 2);
        $this->assertRoundAdvancedSummary(1, [
            'source_round' => 1,
            'generated_round' => 2,
            'games_created' => 2,
            'players_advanced' => 2,
            'byes_created' => 2,
            'empty_matches_created' => 0,
        ]);
        $this->assertSame(
            'Generar siguiente ronda',
            CompetitionStatusResolver::resolve($competition->fresh())['next_action'],
        );

        // Ronda sin partidos pendientes: avanza con la operación normal.
        $context->generateBracketNextRound($bracket)->assertCreated();

        $this->assertRound($bracket, 3, [1 => ['match', $b1->id, $c1->id]]);
        $final = $this->roundGames($bracket, 3)->sole();
        $this->assertSame('Final', $final->round);
        $this->assertSame(GameStatus::Pending, $final->status);
        $this->assertNotNull($final->best_of);
        $this->assertRoundAdvancedSummary(2, [
            'source_round' => 2,
            'generated_round' => 3,
            'games_created' => 1,
            'players_advanced' => 2,
            'byes_created' => 0,
            'empty_matches_created' => 0,
        ]);

        $context->finishGameByEntryViaApi($final, $b1->id)->assertOk();

        $this->assertSame('completed', CompetitionStatusResolver::resolve($competition->fresh())['code']);
        $this->assertSame([[1, 1], [1, 4]], $this->emptyPositions($bracket));

        $groupA = $this->groupStandingOrder($competition, 'Grupo A');
        $groupD = $this->groupStandingOrder($competition, 'Grupo D');

        // Reglas vigentes: los perdedores de cuartos quedan 5-8 aunque nadie
        // perdió una semifinal; los eliminados en grupos siguen a los 4
        // participantes de la llave.
        $this->assertFinalStandings($competition, [
            $b1->id => [1, 1, CompetitionFinalStandingSource::Final],
            $c1->id => [2, 2, CompetitionFinalStandingSource::Final],
            $b2->id => [5, 8, CompetitionFinalStandingSource::Quarterfinal],
            $c2->id => [5, 8, CompetitionFinalStandingSource::Quarterfinal],
            $b3->id => [5, 8, CompetitionFinalStandingSource::GroupStage],
            $c3->id => [5, 8, CompetitionFinalStandingSource::GroupStage],
            $groupA[0] => [5, 8, CompetitionFinalStandingSource::GroupStage],
            $groupD[0] => [5, 8, CompetitionFinalStandingSource::GroupStage],
            $groupA[1] => [9, 10, CompetitionFinalStandingSource::GroupStage],
            $groupD[1] => [9, 10, CompetitionFinalStandingSource::GroupStage],
            $groupA[2] => [11, 12, CompetitionFinalStandingSource::GroupStage],
            $groupD[2] => [11, 12, CompetitionFinalStandingSource::GroupStage],
        ]);
        $this->assertRankingPoints($competition, [
            $b1->id => 100,
            $c1->id => 70,
            $b2->id => 25,
            $c2->id => 25,
        ], defaultPoints: 2, expectedRows: 12);

        $this->getJson($context->apiUrl("competitions/{$competition->id}/final-standings"))
            ->assertOk()
            ->assertJsonCount(12, 'data');

        $context->closeTournament($competition->tournament)->assertOk();
        $this->assertSame(TournamentStatus::Finished, $competition->tournament->fresh()->status);
    }

    // B. Un único cruce vacío ----------------------------------------------

    public function test_single_empty_cross_produces_one_later_bye_without_shifting_anyone(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        // P1 (A1/D2) vacío, P4 BYE de D1, P2 y P3 reales.
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['A' => 3, 'D' => 2]);
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $bracket = $this->bracket($competition);

        $this->playRoundViaApi($context, $bracket, 1);
        $context->generateBracketNextRound($bracket)->assertCreated();

        $this->assertRound($bracket, 2, [
            1 => ['bye', $groups['B'][0]->id, null],
            2 => ['match', $groups['C'][0]->id, $groups['D'][0]->id],
        ]);
        $this->assertSame([[1, 1]], $this->emptyPositions($bracket));
        $this->assertRoundAdvancedSummary(1, [
            'source_round' => 1,
            'generated_round' => 2,
            'games_created' => 2,
            'players_advanced' => 3,
            'byes_created' => 1,
            'empty_matches_created' => 0,
        ]);
    }

    // C y D. Dos vacíos consecutivos: nuevo cruce vacío y vacante en varias rondas

    public function test_two_consecutive_empty_crosses_propagate_an_empty_cross_and_then_a_bye(): void
    {
        $this->seed(RankingSeeder::class);
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase(
            $context,
            $competition,
            ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
            3,
            inactive: ['A' => 3, 'B' => 3, 'G' => 2, 'H' => 2],
        );
        $first = fn (string $letter): int => $groups[$letter][0]->id;
        $second = fn (string $letter): int => $groups[$letter][1]->id;
        $context->createBracket($competition, qualifiedPerGroup: 2)
            ->assertCreated()
            ->assertJsonPath('data.bracket_size', 16);
        $bracket = $this->bracket($competition);

        $this->assertRound($bracket, 1, [
            3 => ['match', $first('C'), $second('F')],
            4 => ['match', $first('D'), $second('E')],
            5 => ['match', $first('E'), $second('D')],
            6 => ['match', $first('F'), $second('C')],
            7 => ['bye', $first('G'), null],
            8 => ['bye', $first('H'), null],
        ]);
        $this->assertSame([[1, 1], [1, 2]], $this->emptyPositions($bracket));

        Activity::query()->delete();
        $this->playRoundViaApi($context, $bracket, 1);
        $context->generateBracketNextRound($bracket)
            ->assertCreated()
            ->assertJsonPath('data.empty_matches', [
                ['bracket_round' => 1, 'bracket_match' => 1],
                ['bracket_round' => 1, 'bracket_match' => 2],
                ['bracket_round' => 2, 'bracket_match' => 1],
            ]);

        // Cuartos: P1+P2 vacíos → cruce vacío en la posición 1.
        $this->assertRound($bracket, 2, [
            2 => ['match', $first('C'), $first('D')],
            3 => ['match', $first('E'), $first('F')],
            4 => ['match', $first('G'), $first('H')],
        ]);
        $this->assertSame([[1, 1], [1, 2], [2, 1]], $this->emptyPositions($bracket));
        $this->assertSame('Cuartos de final', $this->roundGames($bracket, 2)->first()->round);
        $this->assertRoundAdvancedSummary(1, [
            'source_round' => 1,
            'generated_round' => 2,
            'games_created' => 3,
            'players_advanced' => 6,
            'byes_created' => 0,
            'empty_matches_created' => 1,
        ]);

        // Semifinal: el cruce vacío de cuartos deja un BYE en la semifinal 1.
        $this->playRoundViaApi($context, $bracket, 2);
        $context->generateBracketNextRound($bracket)->assertCreated();
        $this->assertRound($bracket, 3, [
            1 => ['bye', $first('C'), null],
            2 => ['match', $first('E'), $first('G')],
        ]);
        $this->assertByesAreClean($bracket, 3);

        $this->playRoundViaApi($context, $bracket, 3);
        $context->generateBracketNextRound($bracket)->assertCreated();
        $this->assertRound($bracket, 4, [1 => ['match', $first('C'), $first('E')]]);
        $this->playRoundViaApi($context, $bracket, 4);

        $this->assertSame('completed', CompetitionStatusResolver::resolve($competition->fresh())['code']);
        $standings = $this->finalStandingRows($competition);
        $this->assertCount(24, $standings);
        $this->assertSame([1, 1, 'final'], $standings[$first('C')]);
        $this->assertSame([2, 2, 'final'], $standings[$first('E')]);
        $this->assertSame([3, 4, 'semifinal'], $standings[$first('G')]);

        foreach ([$first('D'), $first('F'), $first('H')] as $quarterfinalLoser) {
            $this->assertSame([5, 8, 'quarterfinal'], $standings[$quarterfinalLoser]);
        }

        foreach ([$second('C'), $second('D'), $second('E'), $second('F')] as $firstRoundLoser) {
            $this->assertSame([9, 16, 'round_of_16'], $standings[$firstRoundLoser]);
        }
    }

    // E. BYE desde origen impar y desde origen par ---------------------------

    public function test_bye_from_odd_source_keeps_the_participant_on_side_one(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        // P2 (B1/C2) vacío: la semifinal 1 recibe al ganador de P1 (impar).
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['B' => 3, 'C' => 2]);
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $bracket = $this->bracket($competition);

        $this->assertSame([[1, 2]], $this->emptyPositions($bracket));
        $this->playRoundViaApi($context, $bracket, 1);
        $context->generateBracketNextRound($bracket)->assertCreated();

        $this->assertRound($bracket, 2, [
            1 => ['bye', $groups['A'][0]->id, null],
            2 => ['match', $groups['C'][0]->id, $groups['D'][0]->id],
        ]);
    }

    public function test_bye_from_even_source_keeps_the_participant_on_side_one(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        // P1 (A1/D2) vacío: la semifinal 1 recibe al ganador de P2 (par).
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['A' => 3, 'D' => 2]);
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $bracket = $this->bracket($competition);

        $this->playRoundViaApi($context, $bracket, 1);
        $context->generateBracketNextRound($bracket)->assertCreated();

        $bye = $this->roundGames($bracket, 2)->get(1);
        $this->assertTrue((bool) $bye->is_bye);
        $this->assertSame($groups['B'][0]->id, (int) $bye->entry1_id);
        $this->assertNull($bye->entry2_id);
        $this->assertSame((int) $bye->entry1_id, (int) $bye->winner_entry_id);
    }

    // F. Rondas solo con BYE y cruces vacíos ---------------------------------

    public function test_rounds_with_only_byes_and_empty_crosses_advance_with_the_normal_operation(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        // P1 vacío, P2 BYE B1, P3 BYE C1, P4 vacío: ningún partido real.
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['A' => 3, 'B' => 2, 'C' => 2, 'D' => 3]);
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $bracket = $this->bracket($competition);
        [$b1, $c1] = [$groups['B'][0]->id, $groups['C'][0]->id];

        $this->assertRound($bracket, 1, [2 => ['bye', $b1, null], 3 => ['bye', $c1, null]]);

        $context->generateBracketNextRound($bracket)->assertCreated();
        $this->assertRound($bracket, 2, [1 => ['bye', $b1, null], 2 => ['bye', $c1, null]]);

        $context->generateBracketNextRound($bracket)->assertCreated();
        $this->assertRound($bracket, 3, [1 => ['match', $b1, $c1]]);
        $this->assertSame(0, GameSet::query()->whereIn('game_id', Game::query()->where('bracket_id', $bracket->id)->where('is_bye', true)->pluck('id'))->count());
    }

    // G. Modalidades ---------------------------------------------------------

    public function test_doubles_propagate_vacancies_to_a_real_final(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createDoublesCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['A' => 3, 'D' => 3], doubles: true);
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $bracket = $this->bracket($competition);

        $this->playRoundViaApi($context, $bracket, 1);
        $context->generateBracketNextRound($bracket)->assertCreated();
        $this->assertRound($bracket, 2, [
            1 => ['bye', $groups['B'][0]->id, null],
            2 => ['bye', $groups['C'][0]->id, null],
        ]);

        $context->generateBracketNextRound($bracket)->assertCreated();
        $this->assertRound($bracket, 3, [1 => ['match', $groups['B'][0]->id, $groups['C'][0]->id]]);
    }

    public function test_team_byes_and_empty_crosses_never_create_internal_games(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createTeamCompetition(4);
        $entries = $context->registerTeams($competition, 8, 4);
        $groups = [];

        foreach (['A', 'B', 'C', 'D'] as $index => $letter) {
            $groupEntries = [$entries[$index * 2], $entries[($index * 2) + 1]];
            $groups[$letter] = [
                'group' => $context->createGroupWithEntries($competition, $groupEntries, 'Grupo '.$letter),
                'entries' => $groupEntries,
            ];
        }

        foreach (['A', 'D'] as $letter) {
            foreach ($groups[$letter]['entries'] as $entry) {
                $this->markInactive($context, $groups[$letter]['group'], $entry);
            }
        }

        foreach (['B', 'C'] as $letter) {
            $group = $groups[$letter]['group'];
            $context->generateTeamRoundRobin($group)->assertCreated();
            $this->winTeamTie($context, TeamTie::query()->where('group_id', $group->id)->sole(), (int) $groups[$letter]['entries'][0]->id);
        }

        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $bracket = $this->bracket($competition);
        $b1 = (int) $groups['B']['entries'][0]->id;
        $c1 = (int) $groups['C']['entries'][0]->id;
        Activity::query()->delete();

        foreach ($this->roundTeamTies($bracket, 1) as $teamTie) {
            $this->winTeamTie($context, $teamTie, (int) $teamTie->entry1_id);
        }

        $context->generateBracketNextRound($bracket)->assertCreated();

        $semifinals = $this->roundTeamTies($bracket, 2);
        $this->assertSame([1 => [$b1, null], 2 => [$c1, null]], $semifinals->map(
            fn (TeamTie $tie): array => [(int) $tie->entry1_id, $tie->entry2_id === null ? null : (int) $tie->entry2_id],
        )->all());

        foreach ($semifinals as $teamTie) {
            $this->assertTrue((bool) $teamTie->is_bye);
            $this->assertSame(TeamTieStatus::Finished, $teamTie->status);
            $this->assertSame((int) $teamTie->entry1_id, (int) $teamTie->winner_entry_id);
            $this->assertSame(0, $teamTie->teamTieGames()->count());
        }

        $this->assertSame(0, Game::query()->whereNotNull('bracket_id')->count());
        $this->assertRoundAdvancedSummary(1, [
            'source_round' => 1,
            'generated_round' => 2,
            'games_created' => 2,
            'players_advanced' => 2,
            'byes_created' => 2,
            'empty_matches_created' => 0,
            'match_entity' => 'team_tie',
            'team_ties_created' => 2,
        ]);

        $context->generateBracketNextRound($bracket)->assertCreated();

        $final = $this->roundTeamTies($bracket, 3)->sole();
        $this->assertSame([$b1, $c1], [(int) $final->entry1_id, (int) $final->entry2_id]);
        $this->assertFalse((bool) $final->is_bye);
        $this->assertSame(
            $competition->teamTieFormat()->firstOrFail()->slots()->count(),
            $final->teamTieGames()->count(),
        );
        $this->assertSame(
            0,
            TeamTieGame::query()->whereIn('team_tie_id', TeamTie::query()->where('bracket_id', $bracket->id)->where('is_bye', true)->pluck('id'))->count(),
        );
    }

    // H. Integridad en rondas posteriores -----------------------------------

    public function test_second_round_integrity_rejections_are_kept(): void
    {
        $cases = [
            'missing' => [
                function (Bracket $bracket): void {
                    $this->roundGames($bracket, 2)->get(2)->delete();
                },
                'Falta el partido 2 de la ronda actual del cuadro eliminatorio.',
            ],
            'conflict' => [
                function (Bracket $bracket): void {
                    BracketEmptyMatch::query()->create(['bracket_id' => $bracket->id, 'bracket_round' => 2, 'bracket_match' => 2]);
                },
                'El partido 2 de la ronda actual también figura como cruce vacío en el cuadro eliminatorio.',
            ],
            'pending' => [
                fn (Bracket $bracket) => null,
                'La ronda actual todavía tiene partidos sin finalizar.',
            ],
            'finished_without_winner' => [
                function (Bracket $bracket): void {
                    foreach ($this->roundGames($bracket, 2) as $game) {
                        $game->update(['status' => GameStatus::Finished, 'winner_entry_id' => null]);
                    }
                },
                'La ronda actual todavía tiene partidos sin finalizar.',
            ],
            'out_of_range' => [
                function (Bracket $bracket): void {
                    BracketEmptyMatch::query()->where('bracket_id', $bracket->id)->where('bracket_round', 2)->update(['bracket_match' => 5]);
                },
                'La numeración de la ronda actual es inconsistente con la estructura del cuadro eliminatorio (cruce vacío 5).',
            ],
            'future_round' => [
                function (Bracket $bracket): void {
                    BracketEmptyMatch::query()->create(['bracket_id' => $bracket->id, 'bracket_round' => 3, 'bracket_match' => 1]);
                },
                'El cuadro eliminatorio tiene cruces vacíos registrados en una ronda que todavía no fue generada.',
            ],
        ];

        foreach ($cases as $name => [$corrupt, $message]) {
            [$context, $bracket] = $this->eightGroupBracketInSecondRound();
            $corrupt($bracket);

            $gamesBefore = Game::query()->where('bracket_id', $bracket->id)->count();
            $emptyBefore = $this->emptyPositions($bracket);

            $context->generateBracketNextRound($bracket)
                ->assertStatus(422)
                ->assertJsonPath('errors.bracket.0', $message);

            $this->assertSame($gamesBefore, Game::query()->where('bracket_id', $bracket->id)->count(), $name);
            $this->assertSame($emptyBefore, $this->emptyPositions($bracket), $name);
            $this->assertSame(0, Activity::query()->where('description', AuditAction::BRACKET_ROUND_ADVANCED->value)->count(), $name);
        }
    }

    // I. Atomicidad ---------------------------------------------------------

    public function test_failure_while_creating_a_later_bye_rolls_back_the_round(): void
    {
        [$context, $bracket] = $this->fourGroupBracketWithFirstRoundPlayed(['A' => 3, 'D' => 3]);

        // La semifinal 1 (BYE) se crea; la 2 (BYE) falla.
        Event::listen('eloquent.creating: '.Game::class, function (Game $game): void {
            if ((bool) $game->is_bye && (int) $game->bracket_round === 2 && (int) $game->bracket_match === 2) {
                throw new RuntimeException('Fallo forzado al crear un BYE.');
            }
        });

        $this->assertAdvanceRolledBack($context, $bracket, nextRound: 2);
    }

    public function test_failure_while_creating_a_later_empty_cross_rolls_back_the_round(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        // P7 y P8 vacíos: el cruce vacío de cuartos es el último en crearse.
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], 3, inactive: ['A' => 2, 'B' => 2, 'G' => 3, 'H' => 3]);
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $bracket = $this->bracket($competition);
        $this->assertSame([[1, 7], [1, 8]], $this->emptyPositions($bracket));
        $this->playRoundViaApi($context, $bracket, 1);

        Event::listen('eloquent.creating: '.BracketEmptyMatch::class, function (BracketEmptyMatch $empty): void {
            if ((int) $empty->bracket_round === 2) {
                throw new RuntimeException('Fallo forzado al crear un cruce vacío.');
            }
        });

        $this->assertAdvanceRolledBack($context, $bracket, nextRound: 2);
    }

    public function test_failure_while_creating_a_normal_match_rolls_back_the_round(): void
    {
        [$context, $bracket] = $this->eightGroupBracketWithFirstRoundPlayed();

        // El cruce vacío 1 y el partido 2 se crean; el partido 3 falla.
        Event::listen('eloquent.creating: '.Game::class, function (Game $game): void {
            if (! $game->is_bye && (int) $game->bracket_round === 2 && (int) $game->bracket_match === 3) {
                throw new RuntimeException('Fallo forzado al crear un partido.');
            }
        });

        $this->assertAdvanceRolledBack($context, $bracket, nextRound: 2);
    }

    public function test_failure_while_auditing_rolls_back_the_round(): void
    {
        [$context, $bracket] = $this->eightGroupBracketWithFirstRoundPlayed();

        Event::listen('eloquent.creating: '.Activity::class, function (Activity $activity): void {
            if ($activity->description === AuditAction::BRACKET_ROUND_ADVANCED->value) {
                throw new RuntimeException('Fallo forzado al auditar.');
            }
        });

        $this->assertAdvanceRolledBack($context, $bracket, nextRound: 2);
    }

    // J. Corrección de resultados -------------------------------------------

    public function test_winner_change_feeding_a_bye_from_an_even_source_is_rejected_without_changes(): void
    {
        [$context, $bracket] = $this->fourGroupBracketInSemifinals(['A' => 3, 'D' => 2]);
        $source = $this->roundGames($bracket, 1)->get(2);

        $this->assertByeCorrectionRejected($context, $bracket, $source);
    }

    public function test_winner_change_feeding_a_bye_from_an_odd_source_is_rejected_without_changes(): void
    {
        [$context, $bracket] = $this->fourGroupBracketInSemifinals(['B' => 3, 'C' => 2]);
        $source = $this->roundGames($bracket, 1)->get(1);

        $this->assertByeCorrectionRejected($context, $bracket, $source);
    }

    public function test_correction_that_keeps_the_winner_of_a_bye_source_is_allowed(): void
    {
        [$context, $bracket] = $this->fourGroupBracketInSemifinals(['A' => 3, 'D' => 2]);
        $source = $this->roundGames($bracket, 1)->get(2);
        $byeBefore = $this->roundGames($bracket, 2)->get(1)->only(['entry1_id', 'entry2_id', 'winner_entry_id', 'status', 'is_bye']);

        $context->correctResult($source, 'Error de carga en la planilla', $this->sets($source, side1Wins: true, loserPoints: 5))
            ->assertOk();

        $source->refresh();
        $this->assertSame((int) $source->entry1_id, (int) $source->winner_entry_id);
        $this->assertSame(5, (int) $source->sets()->first()->player2_score);
        $this->assertSame($byeBefore, $this->roundGames($bracket, 2)->get(1)->only(['entry1_id', 'entry2_id', 'winner_entry_id', 'status', 'is_bye']));
    }

    public function test_correction_without_a_later_bye_keeps_propagating_to_the_next_match(): void
    {
        [$context, $bracket] = $this->fourGroupBracketInSemifinals(['A' => 3, 'D' => 2]);
        $source = $this->roundGames($bracket, 1)->get(3);
        $newWinner = (int) $source->entry2_id;

        $context->correctResult($source, 'Error de carga en la planilla', $this->sets($source, side1Wins: false))
            ->assertOk();

        $semifinal = $this->roundGames($bracket, 2)->get(2);
        $this->assertSame($newWinner, (int) $semifinal->entry1_id);
        $this->assertFalse((bool) $semifinal->is_bye);
    }

    // K. Final y tercer puesto ----------------------------------------------

    public function test_configuration_leaving_the_final_without_a_rival_is_rejected_at_creation(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        // A y B vacíos, C y D con un elegible: P1 y P2 vacíos → final con un solo participante.
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['A' => 3, 'B' => 3, 'C' => 2, 'D' => 2]);
        Activity::query()->delete();

        foreach ([1, 2] as $attempt) {
            $context->createBracket($competition, qualifiedPerGroup: 2)
                ->assertUnprocessable()
                ->assertJsonPath('errors.qualified_per_group.0', self::FINAL_WITHOUT_RIVAL_MESSAGE);
        }

        $this->assertSame(0, Bracket::query()->count());
        $this->assertSame(0, BracketEmptyMatch::query()->count());
        $this->assertSame(0, BracketEntryOrigin::query()->count());
        $this->assertSame(0, Game::query()->whereNotNull('bracket_id')->count());
        $this->assertSame(0, Activity::query()->count());
    }

    public function test_playoff_mode_with_two_bye_semifinals_finishes_without_third_place(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $competition->update(['third_place_mode' => ThirdPlaceMode::Playoff]);
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['A' => 3, 'D' => 3]);
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $bracket = $this->bracket($competition);

        $this->playRoundViaApi($context, $bracket, 1);
        $context->generateBracketNextRound($bracket)->assertCreated();
        $context->generateBracketNextRound($bracket)->assertCreated();
        $this->playRoundViaApi($context, $bracket, 3);

        $this->assertSame(0, Game::query()->where('bracket_id', $bracket->id)->where('bracket_purpose', 'third_place')->count());
        $this->assertSame('completed', CompetitionStatusResolver::resolve($competition->fresh())['code']);
    }

    public function test_playoff_mode_with_one_bye_semifinal_keeps_existing_third_place_rules(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $competition->update(['third_place_mode' => ThirdPlaceMode::Playoff]);
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['A' => 3, 'D' => 2]);
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $bracket = $this->bracket($competition);

        $this->playRoundViaApi($context, $bracket, 1);
        $context->generateBracketNextRound($bracket)->assertCreated();
        $this->playRoundViaApi($context, $bracket, 2);
        $realSemifinal = $this->roundGames($bracket, 2)->get(2);
        $context->generateBracketNextRound($bracket)->assertCreated();
        $this->playRoundViaApi($context, $bracket, 3);

        // Con una semifinal BYE no hay dos perdedores: no se crea el partido
        // por el tercer puesto (regla vigente) y el perdedor real queda 3-4.
        $this->assertSame(0, Game::query()->where('bracket_id', $bracket->id)->where('bracket_purpose', 'third_place')->count());
        $this->assertSame('completed', CompetitionStatusResolver::resolve($competition->fresh())['code']);
        $this->assertSame(
            [3, 4, 'semifinal'],
            $this->finalStandingRows($competition)[(int) $realSemifinal->entry2_id],
        );
    }

    // Helpers ---------------------------------------------------------------

    /**
     * @return array{TournamentTestContext, Bracket}
     */
    private function fourGroupBracketWithFirstRoundPlayed(array $inactive): array
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: $inactive);
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $bracket = $this->bracket($competition);
        $this->playRoundViaApi($context, $bracket, 1);

        return [$context, $bracket];
    }

    /**
     * @return array{TournamentTestContext, Bracket}
     */
    private function fourGroupBracketInSemifinals(array $inactive): array
    {
        [$context, $bracket] = $this->fourGroupBracketWithFirstRoundPlayed($inactive);
        $context->generateBracketNextRound($bracket)->assertCreated();

        return [$context, $bracket];
    }

    /**
     * Ocho grupos con A y B vacíos y G y H con un solo elegible: P1 y P2
     * vacíos, P7 y P8 BYE.
     *
     * @return array{TournamentTestContext, Bracket}
     */
    private function eightGroupBracketWithFirstRoundPlayed(): array
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], 3, inactive: ['A' => 3, 'B' => 3, 'G' => 2, 'H' => 2]);
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $bracket = $this->bracket($competition);
        $this->playRoundViaApi($context, $bracket, 1);
        Activity::query()->delete();

        return [$context, $bracket];
    }

    /**
     * @return array{TournamentTestContext, Bracket}
     */
    private function eightGroupBracketInSecondRound(): array
    {
        [$context, $bracket] = $this->eightGroupBracketWithFirstRoundPlayed();
        $context->generateBracketNextRound($bracket)->assertCreated();
        Activity::query()->delete();

        return [$context, $bracket];
    }

    private function assertAdvanceRolledBack(TournamentTestContext $context, Bracket $bracket, int $nextRound): void
    {
        $setsBefore = GameSet::query()->count();
        $activitiesBefore = Activity::query()->count();

        $context->generateBracketNextRound($bracket)->assertStatus(500);

        $this->assertSame(0, Game::query()->where('bracket_id', $bracket->id)->where('bracket_round', $nextRound)->count());
        $this->assertSame(0, BracketEmptyMatch::query()->where('bracket_id', $bracket->id)->where('bracket_round', $nextRound)->count());
        $this->assertSame($setsBefore, GameSet::query()->count());
        $this->assertSame($activitiesBefore, Activity::query()->count());
        $this->assertSame(0, Activity::query()->where('description', AuditAction::BRACKET_ROUND_ADVANCED->value)->count());
    }

    private function assertByeCorrectionRejected(TournamentTestContext $context, Bracket $bracket, Game $source): void
    {
        $sourceBefore = [$source->winner_entry_id, $source->sets()->orderBy('set_number')->get(['player1_score', 'player2_score'])->toArray()];
        $roundTwoBefore = $this->roundGames($bracket, 2)->map->only(['id', 'entry1_id', 'entry2_id', 'winner_entry_id', 'status', 'is_bye'])->all();
        $activitiesBefore = Activity::query()->count();

        $context->correctResult($source, 'Error de carga en la planilla', $this->sets($source, side1Wins: false))
            ->assertUnprocessable()
            ->assertJsonPath('errors.dependent_game.0', self::BYE_CORRECTION_MESSAGE);

        $source->refresh();
        $this->assertSame($sourceBefore, [$source->winner_entry_id, $source->sets()->orderBy('set_number')->get(['player1_score', 'player2_score'])->toArray()]);
        $this->assertSame($roundTwoBefore, $this->roundGames($bracket, 2)->map->only(['id', 'entry1_id', 'entry2_id', 'winner_entry_id', 'status', 'is_bye'])->all());
        $this->assertSame($activitiesBefore, Activity::query()->count());
    }

    /**
     * @return list<array{player1_score: int, player2_score: int}>
     */
    private function sets(Game $game, bool $side1Wins, int $loserPoints = 0): array
    {
        $game->loadMissing('competition');
        $setsToWin = (int) ($game->sets_to_win ?? $game->competition->sets_to_win);
        $points = (int) $game->competition->points_per_set;

        return array_fill(0, $setsToWin, $side1Wins
            ? ['player1_score' => $points, 'player2_score' => $loserPoints]
            : ['player1_score' => $loserPoints, 'player2_score' => $points]);
    }

    /**
     * Juega por API los partidos reales pendientes de la ronda: gana el lado 1.
     */
    private function playRoundViaApi(TournamentTestContext $context, Bracket $bracket, int $round): void
    {
        foreach ($this->roundGames($bracket, $round) as $game) {
            if ($game->is_bye || $game->status === GameStatus::Finished) {
                continue;
            }

            $context->finishGameByEntryViaApi($game, (int) $game->entry1_id)->assertOk();
        }
    }

    /**
     * @param  array<int, array{0: string, 1: int, 2: int|null}>  $expected  número => [tipo, lado 1, lado 2]
     */
    private function assertRound(Bracket $bracket, int $round, array $expected): void
    {
        $actual = $this->roundGames($bracket, $round)
            ->map(fn (Game $game): array => [
                $game->is_bye ? 'bye' : 'match',
                (int) $game->entry1_id,
                $game->entry2_id === null ? null : (int) $game->entry2_id,
            ])
            ->all();

        $this->assertSame($expected, $actual);
    }

    private function assertByesAreClean(Bracket $bracket, int $round): void
    {
        foreach ($this->roundGames($bracket, $round)->filter(fn (Game $game): bool => (bool) $game->is_bye) as $bye) {
            $this->assertNull($bye->entry2_id);
            $this->assertSame((int) $bye->entry1_id, (int) $bye->winner_entry_id);
            $this->assertSame(GameStatus::Finished, $bye->status);
            $this->assertNull($bye->playing_table_id);
            $this->assertNull($bye->table_number);
            $this->assertNull($bye->best_of);
            $this->assertNull($bye->sets_to_win);
            $this->assertSame(0, GameSet::query()->where('game_id', $bye->id)->count());
        }
    }

    /**
     * @param  array<string, mixed>  $expected
     */
    private function assertRoundAdvancedSummary(int $sourceRound, array $expected): void
    {
        $activity = Activity::query()
            ->where('description', AuditAction::BRACKET_ROUND_ADVANCED->value)
            ->get()
            ->sole(fn (Activity $activity): bool => data_get($activity->properties, 'summary.source_round') === $sourceRound);

        $this->assertSame($expected, data_get($activity->properties, 'summary'));
    }

    /**
     * @return Collection<int, Game>
     */
    private function roundGames(Bracket $bracket, int $round): Collection
    {
        return Game::query()
            ->where('bracket_id', $bracket->id)
            ->mainBracket()
            ->where('bracket_round', $round)
            ->orderBy('bracket_match')
            ->get()
            ->keyBy(fn (Game $game): int => (int) $game->bracket_match);
    }

    /**
     * @return Collection<int, TeamTie>
     */
    private function roundTeamTies(Bracket $bracket, int $round): Collection
    {
        return TeamTie::query()
            ->where('bracket_id', $bracket->id)
            ->mainBracket()
            ->where('bracket_round', $round)
            ->orderBy('bracket_match')
            ->get()
            ->keyBy(fn (TeamTie $teamTie): int => (int) $teamTie->bracket_match);
    }

    /**
     * @return list<array{int, int}>
     */
    private function emptyPositions(Bracket $bracket): array
    {
        return BracketEmptyMatch::query()
            ->where('bracket_id', $bracket->id)
            ->orderBy('bracket_round')
            ->orderBy('bracket_match')
            ->get()
            ->map(fn (BracketEmptyMatch $empty): array => [(int) $empty->bracket_round, (int) $empty->bracket_match])
            ->all();
    }

    private function bracket(Competition $competition): Bracket
    {
        return Bracket::query()->where('competition_id', $competition->id)->sole();
    }

    /**
     * @param  array<int, array{0: int, 1: int, 2: CompetitionFinalStandingSource}>  $expected
     */
    private function assertFinalStandings(Competition $competition, array $expected): void
    {
        $expected = array_map(fn (array $row): array => [$row[0], $row[1], $row[2]->value], $expected);
        ksort($expected);

        $this->assertSame($expected, $this->finalStandingRows($competition));
    }

    /**
     * @return array<int, array{0: int, 1: int, 2: string}>
     */
    private function finalStandingRows(Competition $competition): array
    {
        return CompetitionFinalStanding::query()
            ->where('competition_id', $competition->id)
            ->orderBy('competition_entry_id')
            ->get()
            ->mapWithKeys(fn (CompetitionFinalStanding $row): array => [
                (int) $row->competition_entry_id => [
                    (int) $row->position,
                    (int) $row->position_range_end,
                    $row->source instanceof CompetitionFinalStandingSource ? $row->source->value : (string) $row->source,
                ],
            ])
            ->all();
    }

    /**
     * @param  array<int, int>  $pointsByEntry
     */
    private function assertRankingPoints(Competition $competition, array $pointsByEntry, int $defaultPoints, int $expectedRows): void
    {
        $ranking = Ranking::query()->where('name', RankingSeeder::SINGLES_NAME)->firstOrFail();
        $transactions = RankingTransaction::query()
            ->where('ranking_id', $ranking->id)
            ->where('competition_id', $competition->id)
            ->get();

        $this->assertCount($expectedRows, $transactions);

        $playerEntry = CompetitionEntryMember::query()
            ->whereIn('competition_entry_id', $competition->entries()->pluck('id'))
            ->pluck('competition_entry_id', 'player_id');

        foreach ($transactions as $transaction) {
            $entryId = (int) $playerEntry[(int) $transaction->player_id];
            $this->assertSame($pointsByEntry[$entryId] ?? $defaultPoints, (int) $transaction->points);
        }
    }

    /**
     * @return list<int>
     */
    private function groupStandingOrder(Competition $competition, string $groupName): array
    {
        $group = Group::query()->where('competition_id', $competition->id)->where('name', $groupName)->sole();

        return app(GroupStandingsResolver::class)
            ->calculate($group)
            ->standings
            ->map(fn ($standing): int => (int) $standing->competitionEntryId)
            ->values()
            ->all();
    }

    /**
     * @param  list<string>  $letters
     * @param  array<string, int>  $inactive
     * @return array<string, list<CompetitionEntry>>
     */
    private function createGroupPhase(
        TournamentTestContext $context,
        Competition $competition,
        array $letters,
        int $size,
        array $inactive = [],
        bool $doubles = false,
    ): array {
        $players = $context->createPlayers(count($letters) * $size * ($doubles ? 2 : 1));
        $entriesByGroup = [];

        foreach ($letters as $groupIndex => $letter) {
            $entries = [];

            for ($index = 0; $index < $size; $index++) {
                $slot = ($groupIndex * $size) + $index;
                $entries[] = $doubles
                    ? $context->registerPair($competition, $players[$slot * 2], $players[($slot * 2) + 1])
                    : $context->registerPlayer($competition, $players[$slot]);
            }

            $group = $context->createGroupWithEntries($competition, $entries, 'Grupo '.$letter);
            $inactiveCount = $inactive[$letter] ?? 0;

            foreach (array_slice($entries, $size - $inactiveCount) as $entry) {
                $this->markInactive($context, $group, $entry);
            }

            $active = array_slice($entries, 0, $size - $inactiveCount);

            if (count($active) >= 2) {
                $context->generateRoundRobin($group)->assertCreated();
                $rank = array_flip(array_map(fn (CompetitionEntry $entry): int => $entry->id, $active));

                foreach ($group->games()->get() as $game) {
                    $winnerEntryId = $rank[(int) $game->entry1_id] < $rank[(int) $game->entry2_id]
                        ? (int) $game->entry1_id
                        : (int) $game->entry2_id;

                    $context->finishGameByEntry($game, $winnerEntryId);
                }
            }

            $entriesByGroup[$letter] = $entries;
        }

        return $entriesByGroup;
    }

    private function markInactive(TournamentTestContext $context, Group $group, CompetitionEntry $entry): void
    {
        $this->postJson($context->apiUrl("groups/{$group->id}/player-status"), [
            'competition_entry_id' => $entry->id,
            'status' => 'disqualified',
        ])->assertCreated();
    }

    private function winTeamTie(TournamentTestContext $context, TeamTie $teamTie, int $winnerEntryId): void
    {
        foreach ([1, 2, 3] as $slotOrder) {
            $teamTie->refresh();

            if ($teamTie->status === TeamTieStatus::Finished) {
                return;
            }

            $rubber = $teamTie->teamTieGames()->where('slot_order', $slotOrder)->firstOrFail();
            $requiredPerSide = $rubber->modality === TeamTieModality::Doubles ? 2 : 1;

            $context->setTeamTieGameLineup($rubber, [
                'entry1_player_ids' => $this->memberPlayerIds((int) $teamTie->entry1_id, $requiredPerSide),
                'entry2_player_ids' => $this->memberPlayerIds((int) $teamTie->entry2_id, $requiredPerSide),
            ])->assertOk();

            $context->finishGameByEntryViaApi($rubber->game->fresh(), $winnerEntryId)->assertOk();
        }
    }

    /**
     * @return list<int>
     */
    private function memberPlayerIds(int $entryId, int $count): array
    {
        return CompetitionEntryMember::query()
            ->where('competition_entry_id', $entryId)
            ->orderBy('member_order')
            ->limit($count)
            ->pluck('player_id')
            ->map(fn ($id): int => (int) $id)
            ->all();
    }
}
