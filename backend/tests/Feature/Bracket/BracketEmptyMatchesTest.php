<?php

namespace Tests\Feature\Bracket;

use App\Enums\AuditAction;
use App\Enums\CompetitionFormat;
use App\Enums\GameStatus;
use App\Enums\TeamTieModality;
use App\Models\Bracket;
use App\Models\BracketEmptyMatch;
use App\Models\BracketEntryOrigin;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\CompetitionEntryMember;
use App\Models\Game;
use App\Models\GameSet;
use App\Models\Group;
use App\Models\TeamTie;
use App\Models\TeamTieGame;
use Illuminate\Database\QueryException;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Event;
use RuntimeException;
use Spatie\Activitylog\Models\Activity;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

/**
 * Etapa 2B.2b: un cruce de primera ronda sin ningún participante se guarda
 * como BracketEmptyMatch (ronda y número), sin partido ni enfrentamiento. La
 * propagación entre rondas (2B.2c) se cubre en BracketVacancyPropagationTest.
 */
class BracketEmptyMatchesTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    // A. Grupos completos ---------------------------------------------------

    public function test_complete_groups_keep_crosses_and_create_no_empty_matches(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3);
        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 2)
            ->assertCreated()
            ->assertJsonPath('data.bracket_size', 8)
            ->assertJsonPath('data.byes_count', 0)
            ->assertJsonPath('data.empty_matches', []);

        $this->assertSame([
            1 => [$groups['A'][0]->id, $groups['D'][1]->id],
            2 => [$groups['B'][0]->id, $groups['C'][1]->id],
            3 => [$groups['C'][0]->id, $groups['B'][1]->id],
            4 => [$groups['D'][0]->id, $groups['A'][1]->id],
        ], $this->firstRoundPairs($competition));
        $this->assertSame(0, BracketEmptyMatch::query()->count());
        $this->assertCreatedSummary([
            'qualified_players' => 8,
            'bracket_size' => 8,
            'byes_count' => 0,
            'games_created' => 4,
            'empty_matches_count' => 0,
        ]);
    }

    // B. Vacantes sin cruces vacíos -----------------------------------------

    public function test_vacancies_without_empty_crosses_keep_the_same_byes(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['D' => 3]);
        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 2)
            ->assertCreated()
            ->assertJsonPath('data.byes_count', 2)
            ->assertJsonPath('data.empty_matches', []);

        $this->assertSame([
            1 => [$groups['A'][0]->id, null],
            2 => [$groups['B'][0]->id, $groups['C'][1]->id],
            3 => [$groups['C'][0]->id, $groups['B'][1]->id],
            4 => [$groups['A'][1]->id, null],
        ], $this->firstRoundPairs($competition));
        $this->assertSame(0, BracketEmptyMatch::query()->count());
        $this->assertCreatedSummary([
            'qualified_players' => 6,
            'bracket_size' => 8,
            'byes_count' => 2,
            'games_created' => 4,
            'empty_matches_count' => 0,
        ]);
    }

    // C. Dos grupos vacíos: dos cruces vacíos -------------------------------

    public function test_two_empty_groups_persist_two_empty_crosses_in_their_positions(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['A' => 3, 'D' => 3]);
        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 2)
            ->assertCreated()
            ->assertJsonPath('data.bracket_size', 8)
            ->assertJsonPath('data.byes_count', 0)
            ->assertJsonPath('data.empty_matches', [
                ['bracket_round' => 1, 'bracket_match' => 1],
                ['bracket_round' => 1, 'bracket_match' => 4],
            ]);

        $bracket = $this->bracket($competition);

        $this->assertSame([
            2 => [$groups['B'][0]->id, $groups['C'][1]->id],
            3 => [$groups['C'][0]->id, $groups['B'][1]->id],
        ], $this->firstRoundPairs($competition));
        $this->assertSame([[1, 1], [1, 4]], $this->emptyPositions($bracket));

        $games = $this->firstRoundGames($bracket);
        $this->assertCount(2, $games);
        $this->assertTrue($games->every(fn (Game $game): bool => ! $game->is_bye && $game->status === GameStatus::Pending));
        $this->assertSame(0, (int) $bracket->byes_count);

        $this->assertOrigins($bracket, [
            $groups['B'][0]->id => ['Grupo B', 1],
            $groups['B'][1]->id => ['Grupo B', 2],
            $groups['C'][0]->id => ['Grupo C', 1],
            $groups['C'][1]->id => ['Grupo C', 2],
        ]);

        $activity = $this->bracketCreatedActivity();
        $this->assertSame($bracket->id, data_get($activity->properties, 'new.bracket_id'));
        $this->assertSame(8, data_get($activity->properties, 'new.bracket_size'));
        $this->assertCreatedSummary([
            'qualified_players' => 4,
            'bracket_size' => 8,
            'byes_count' => 0,
            'games_created' => 2,
            'empty_matches_count' => 2,
        ]);
    }

    // D. Un único cruce vacío ----------------------------------------------

    public function test_single_empty_cross_keeps_every_other_cross_and_bye_in_place(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        // A vacío y D con un solo elegible: P1 (A1 vs D2) vacío y P4 (D1 vs A2) BYE.
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['A' => 3, 'B' => 1, 'D' => 2]);
        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $bracket = $this->bracket($competition);

        $this->assertSame([[1, 1]], $this->emptyPositions($bracket));
        $this->assertSame([
            2 => [$groups['B'][0]->id, $groups['C'][1]->id],
            3 => [$groups['C'][0]->id, $groups['B'][1]->id],
            4 => [$groups['D'][0]->id, null],
        ], $this->firstRoundPairs($competition));
        $bye = $this->firstRoundGames($bracket)->get(4);
        $this->assertTrue((bool) $bye->is_bye);
        $this->assertSame((int) $groups['D'][0]->id, (int) $bye->winner_entry_id);
        $this->assertCreatedSummary([
            'qualified_players' => 5,
            'bracket_size' => 8,
            'byes_count' => 1,
            'games_created' => 3,
            'empty_matches_count' => 1,
        ]);
    }

    // E. Integridad estructural ---------------------------------------------

    public function test_missing_match_without_empty_record_is_still_rejected(): void
    {
        [$context, $bracket] = $this->bracketWithTwoEmptyCrosses();
        $this->firstRoundGames($bracket)->get(2)->delete();

        $this->assertAdvanceRejected($context, $bracket, 'Falta el partido 2 de la ronda actual del cuadro eliminatorio.');
    }

    public function test_match_and_empty_record_in_the_same_position_are_rejected(): void
    {
        [$context, $bracket] = $this->bracketWithTwoEmptyCrosses();
        BracketEmptyMatch::query()->create(['bracket_id' => $bracket->id, 'bracket_round' => 1, 'bracket_match' => 2]);

        $this->assertAdvanceRejected(
            $context,
            $bracket,
            'El partido 2 de la ronda actual también figura como cruce vacío en el cuadro eliminatorio.',
        );
    }

    public function test_empty_record_outside_the_structure_is_rejected(): void
    {
        [$context, $bracket] = $this->bracketWithTwoEmptyCrosses();
        BracketEmptyMatch::query()->where('bracket_id', $bracket->id)->where('bracket_match', 4)->update(['bracket_match' => 5]);

        $this->assertAdvanceRejected(
            $context,
            $bracket,
            'La numeración de la ronda actual es inconsistente con la estructura del cuadro eliminatorio (cruce vacío 5).',
        );
    }

    public function test_empty_record_in_a_round_not_yet_generated_is_rejected(): void
    {
        [$context, $bracket] = $this->bracketWithTwoEmptyCrosses();
        BracketEmptyMatch::query()->create(['bracket_id' => $bracket->id, 'bracket_round' => 2, 'bracket_match' => 1]);

        $this->assertAdvanceRejected(
            $context,
            $bracket,
            'El cuadro eliminatorio tiene cruces vacíos registrados en una ronda que todavía no fue generada.',
        );
    }

    public function test_round_incompatible_with_bracket_size_is_rejected(): void
    {
        [$context, $bracket] = $this->bracketWithTwoEmptyCrosses();
        $bracket->update(['bracket_size' => 2]);
        BracketEmptyMatch::query()->where('bracket_id', $bracket->id)->delete();
        Game::query()->where('bracket_id', $bracket->id)->update(['bracket_round' => 2]);

        $this->assertAdvanceRejected(
            $context,
            $bracket,
            'La ronda actual no corresponde a la estructura del cuadro eliminatorio.',
        );
    }

    public function test_duplicated_empty_record_is_rejected_by_the_database(): void
    {
        [, $bracket] = $this->bracketWithTwoEmptyCrosses();

        $this->expectException(QueryException::class);

        BracketEmptyMatch::query()->create(['bracket_id' => $bracket->id, 'bracket_round' => 1, 'bracket_match' => 1]);
    }

    // F. Modalidades ---------------------------------------------------------

    public function test_doubles_persist_empty_crosses(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createDoublesCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['A' => 3, 'D' => 3], doubles: true);

        $context->createBracket($competition, qualifiedPerGroup: 2)
            ->assertCreated()
            ->assertJsonPath('data.empty_matches', [
                ['bracket_round' => 1, 'bracket_match' => 1],
                ['bracket_round' => 1, 'bracket_match' => 4],
            ]);

        $this->assertSame([
            2 => [$groups['B'][0]->id, $groups['C'][1]->id],
            3 => [$groups['C'][0]->id, $groups['B'][1]->id],
        ], $this->firstRoundPairs($competition));
    }

    public function test_team_empty_cross_creates_no_team_tie_nor_internal_games(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createTeamCompetition(4);
        $entries = $context->registerTeams($competition, 8, 4);
        $groupsByLetter = [];

        foreach (['A', 'B', 'C', 'D'] as $index => $letter) {
            $groupEntries = [$entries[$index * 2], $entries[($index * 2) + 1]];
            $groupsByLetter[$letter] = [
                'group' => $context->createGroupWithEntries($competition, $groupEntries, 'Grupo '.$letter),
                'entries' => $groupEntries,
            ];
        }

        foreach (['A', 'D'] as $letter) {
            foreach ($groupsByLetter[$letter]['entries'] as $entry) {
                $this->markInactive($context, $groupsByLetter[$letter]['group'], $entry);
            }
        }

        foreach (['B', 'C'] as $letter) {
            $group = $groupsByLetter[$letter]['group'];
            $context->generateTeamRoundRobin($group)->assertCreated();
            $this->winTeamTie(
                $context,
                TeamTie::query()->where('group_id', $group->id)->sole(),
                (int) $groupsByLetter[$letter]['entries'][0]->id,
            );
        }

        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 2)
            ->assertCreated()
            ->assertJsonPath('data.byes_count', 0)
            ->assertJsonPath('data.empty_matches', [
                ['bracket_round' => 1, 'bracket_match' => 1],
                ['bracket_round' => 1, 'bracket_match' => 4],
            ]);

        $bracket = $this->bracket($competition);
        $teamTies = TeamTie::query()->where('bracket_id', $bracket->id)->orderBy('bracket_match')->get();

        $this->assertSame([2, 3], $teamTies->pluck('bracket_match')->map(fn ($n): int => (int) $n)->all());
        $this->assertSame([
            [(int) $groupsByLetter['B']['entries'][0]->id, (int) $groupsByLetter['C']['entries'][1]->id],
            [(int) $groupsByLetter['C']['entries'][0]->id, (int) $groupsByLetter['B']['entries'][1]->id],
        ], $teamTies->map(fn (TeamTie $tie): array => [(int) $tie->entry1_id, (int) $tie->entry2_id])->all());
        // Solo los dos enfrentamientos reales materializan partidos internos.
        $slotsPerTie = $competition->teamTieFormat()->firstOrFail()->slots()->count();
        $rubbersPerTie = $teamTies->map(fn (TeamTie $tie): int => $tie->teamTieGames()->count())->all();
        $this->assertGreaterThan(0, $slotsPerTie);
        $this->assertSame([$slotsPerTie, $slotsPerTie], $rubbersPerTie);
        $this->assertSame(
            $slotsPerTie * 2,
            TeamTieGame::query()->whereHas('teamTie', fn ($query) => $query->where('bracket_id', $bracket->id))->count(),
        );
        $this->assertSame(0, TeamTie::query()->where('bracket_id', $bracket->id)->whereIn('bracket_match', [1, 4])->count());
        $this->assertSame([[1, 1], [1, 4]], $this->emptyPositions($bracket));
        $this->assertSame(0, Game::query()->whereNotNull('bracket_id')->count());
        $this->assertCreatedSummary([
            'qualified_players' => 4,
            'bracket_size' => 8,
            'byes_count' => 0,
            'games_created' => 2,
            'empty_matches_count' => 2,
            'match_entity' => 'team_tie',
            'team_ties_created' => 2,
        ]);
    }

    // G. Atomicidad ---------------------------------------------------------

    public function test_failure_while_persisting_empty_crosses_rolls_back_everything(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['A' => 3, 'D' => 3]);
        $gamesBefore = Game::query()->count();
        Activity::query()->delete();

        // El cruce vacío 1 se guarda; el 4 falla.
        Event::listen('eloquent.creating: '.BracketEmptyMatch::class, function (BracketEmptyMatch $empty): void {
            if ((int) $empty->bracket_match === 4) {
                throw new RuntimeException('Fallo forzado al guardar un cruce vacío.');
            }
        });

        $this->assertCreationRolledBack($context, $competition, $gamesBefore);
    }

    public function test_failure_while_auditing_rolls_back_empty_crosses(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['A' => 3, 'D' => 3]);
        $gamesBefore = Game::query()->count();
        Activity::query()->delete();

        Event::listen('eloquent.creating: '.Activity::class, function (): void {
            throw new RuntimeException('Fallo forzado al auditar.');
        });

        $this->assertCreationRolledBack($context, $competition, $gamesBefore);
    }

    // H. Ciclo de vida ------------------------------------------------------

    public function test_deleting_the_bracket_cascades_its_empty_crosses(): void
    {
        [, $bracket] = $this->bracketWithTwoEmptyCrosses();
        $this->assertSame(2, BracketEmptyMatch::query()->where('bracket_id', $bracket->id)->count());

        $bracket->delete();

        $this->assertSame(0, BracketEmptyMatch::query()->count());
    }

    public function test_group_regeneration_leaves_no_orphan_empty_crosses(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(8);
        $context->registerPlayers($competition, $players);
        $context->generateRandomGroups($competition, groupsCount: 4)->assertCreated();

        $bracket = Bracket::query()->create([
            'competition_id' => $competition->id,
            'name' => 'Eliminatoria',
            'qualifiers_per_group' => 2,
            'bracket_size' => 8,
            'byes_count' => 0,
        ]);
        BracketEmptyMatch::query()->create(['bracket_id' => $bracket->id, 'bracket_round' => 1, 'bracket_match' => 1]);
        BracketEmptyMatch::query()->create(['bracket_id' => $bracket->id, 'bracket_round' => 1, 'bracket_match' => 4]);

        $context->regenerateRandomGroups($competition, groupsCount: 4)
            ->assertCreated()
            ->assertJsonPath('bracket_removed', true);

        $this->assertDatabaseCount('brackets', 0);
        $this->assertSame(0, BracketEmptyMatch::query()->count());
    }

    // I. API ----------------------------------------------------------------

    public function test_show_exposes_empty_matches_only_with_their_position(): void
    {
        [$context, $bracket] = $this->bracketWithTwoEmptyCrosses();
        $competition = $bracket->competition;

        $response = $context->showBracket($competition)
            ->assertOk()
            ->assertJsonPath('data.empty_matches', [
                ['bracket_round' => 1, 'bracket_match' => 1],
                ['bracket_round' => 1, 'bracket_match' => 4],
            ]);

        $this->assertCount(2, $response->json('data.games'));
        $this->assertSame([2, 3], array_map(fn (array $game): int => (int) $game['bracket_match'], $response->json('data.games')));
        $this->assertSame([], $response->json('data.team_ties'));
    }

    public function test_show_and_next_round_return_an_empty_list_without_empty_crosses(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B'], 3);
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();

        $context->showBracket($competition)->assertOk()->assertJsonPath('data.empty_matches', []);

        $bracket = $this->bracket($competition);
        foreach ($this->firstRoundGames($bracket) as $game) {
            $context->finishGameByEntry($game, (int) $game->entry1_id);
        }

        $context->generateBracketNextRound($bracket)
            ->assertCreated()
            ->assertJsonPath('data.empty_matches', []);
    }

    // J. Avance desde cruces vacíos (2B.2c) ---------------------------------

    public function test_advance_from_a_round_with_empty_crosses_propagates_byes(): void
    {
        [$context, $bracket] = $this->bracketWithTwoEmptyCrosses();
        $firstRound = $this->firstRoundGames($bracket);

        foreach ($firstRound as $game) {
            $context->finishGameByEntry($game, (int) $game->entry1_id);
        }

        $context->generateBracketNextRound($bracket)
            ->assertCreated()
            ->assertJsonPath('data.empty_matches', [
                ['bracket_round' => 1, 'bracket_match' => 1],
                ['bracket_round' => 1, 'bracket_match' => 4],
            ]);

        $semifinals = Game::query()->where('bracket_id', $bracket->id)->where('bracket_round', 2)->orderBy('bracket_match')->get();
        $this->assertSame(
            [[1, (int) $firstRound[2]->entry1_id], [2, (int) $firstRound[3]->entry1_id]],
            $semifinals->map(fn (Game $game): array => [(int) $game->bracket_match, (int) $game->entry1_id])->all(),
        );
        $this->assertTrue($semifinals->every(fn (Game $game): bool => (bool) $game->is_bye));
    }

    public function test_advance_is_still_rejected_while_real_matches_are_pending(): void
    {
        [$context, $bracket] = $this->bracketWithTwoEmptyCrosses();

        $this->assertAdvanceRejected($context, $bracket, 'La ronda actual todavía tiene partidos sin finalizar.');
    }

    // K. Estrategias sin cambios --------------------------------------------

    public function test_one_qualifier_per_group_keeps_its_values(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D', 'E', 'F'], 2);
        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 1)->assertCreated()->assertJsonPath('data.empty_matches', []);

        $this->assertCreatedSummary([
            'qualified_players' => 6,
            'bracket_size' => 8,
            'byes_count' => 2,
            'games_created' => 4,
            'empty_matches_count' => 0,
        ]);
    }

    public function test_three_qualifiers_template_keeps_its_values(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C'], 3);
        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 3)->assertCreated()->assertJsonPath('data.empty_matches', []);

        $this->assertCreatedSummary([
            'qualified_players' => 9,
            'bracket_size' => 16,
            'byes_count' => 7,
            'games_created' => 8,
            'empty_matches_count' => 0,
        ]);
    }

    public function test_three_qualifiers_direct_assembly_keeps_its_values(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B'], 3);
        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 3)->assertCreated()->assertJsonPath('data.empty_matches', []);

        $this->assertCreatedSummary([
            'qualified_players' => 6,
            'bracket_size' => 8,
            'byes_count' => 2,
            'games_created' => 4,
            'empty_matches_count' => 0,
        ]);
    }

    public function test_three_qualifiers_play_in_keeps_its_values(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $letters = array_map(fn (int $index): string => 'G'.str_pad((string) $index, 2, '0', STR_PAD_LEFT), range(1, 16));
        $this->createGroupPhase($context, $competition, $letters, 3);
        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 3)->assertCreated()->assertJsonPath('data.empty_matches', []);

        $this->assertCreatedSummary([
            'qualified_players' => 48,
            'bracket_size' => 64,
            'byes_count' => 16,
            'games_created' => 32,
            'empty_matches_count' => 0,
        ]);
    }

    public function test_three_qualifiers_still_reject_vacancies(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C'], 3, inactive: ['A' => 1]);
        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 3)
            ->assertUnprocessable()
            ->assertJsonPath(
                'errors.qualified_per_group.0',
                'No se puede generar la llave: Grupo A no dispone del 3.º clasificado requerido por la plantilla.',
            );

        $this->assertSame(0, Bracket::query()->count());
        $this->assertSame(0, BracketEmptyMatch::query()->count());
    }

    public function test_four_qualifiers_per_group_keep_their_values(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B'], 4);
        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 4)->assertCreated()->assertJsonPath('data.empty_matches', []);

        $this->assertCreatedSummary([
            'qualified_players' => 8,
            'bracket_size' => 8,
            'byes_count' => 0,
            'games_created' => 4,
            'empty_matches_count' => 0,
        ]);
    }

    public function test_direct_knockout_keeps_its_values(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition(format: CompetitionFormat::KnockoutDirect);
        $context->registerPlayers($competition, $context->createPlayers(6));
        Activity::query()->delete();

        $context->createBracket($competition)->assertCreated()->assertJsonPath('data.empty_matches', []);

        $this->assertCreatedSummary([
            'qualified_players' => 6,
            'bracket_size' => 8,
            'byes_count' => 2,
            'games_created' => 4,
            'empty_matches_count' => 0,
        ]);
    }

    // Helpers ---------------------------------------------------------------

    /**
     * @return array{TournamentTestContext, Bracket}
     */
    private function bracketWithTwoEmptyCrosses(): array
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['A' => 3, 'D' => 3]);
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();

        return [$context, $this->bracket($competition)];
    }

    private function assertAdvanceRejected(TournamentTestContext $context, Bracket $bracket, string $message): void
    {
        $gamesBefore = $this->bracketGamesSnapshot($bracket);
        $emptyBefore = $this->emptyPositions($bracket);
        $setsBefore = GameSet::query()->count();
        $activitiesBefore = Activity::query()->count();

        $context->generateBracketNextRound($bracket)
            ->assertStatus(422)
            ->assertJsonPath('errors.bracket.0', $message);

        $this->assertSame($gamesBefore, $this->bracketGamesSnapshot($bracket));
        $this->assertSame($emptyBefore, $this->emptyPositions($bracket));
        $this->assertSame($setsBefore, GameSet::query()->count());
        $this->assertSame($activitiesBefore, Activity::query()->count());
        $this->assertSame(0, Activity::query()->where('description', AuditAction::BRACKET_ROUND_ADVANCED->value)->count());
    }

    private function assertCreationRolledBack(TournamentTestContext $context, Competition $competition, int $gamesBefore): void
    {
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertStatus(500);

        $this->assertSame(0, Bracket::query()->count());
        $this->assertSame(0, BracketEmptyMatch::query()->count());
        $this->assertSame(0, BracketEntryOrigin::query()->count());
        $this->assertSame($gamesBefore, Game::query()->count());
        $this->assertSame(0, Game::query()->whereNotNull('bracket_id')->count());
        $this->assertSame(0, Activity::query()->count());
    }

    /**
     * @param  array<string, mixed>  $expected
     */
    private function assertCreatedSummary(array $expected): void
    {
        $this->assertSame($expected, data_get($this->bracketCreatedActivity()->properties, 'summary'));
    }

    private function bracketCreatedActivity(): Activity
    {
        return Activity::query()->where('description', AuditAction::BRACKET_CREATED->value)->sole();
    }

    private function bracket(Competition $competition): Bracket
    {
        return Bracket::query()->where('competition_id', $competition->id)->sole();
    }

    /**
     * @return Collection<int, Game>
     */
    private function firstRoundGames(Bracket $bracket): Collection
    {
        return Game::query()
            ->where('bracket_id', $bracket->id)
            ->where('bracket_round', 1)
            ->orderBy('bracket_match')
            ->get()
            ->keyBy(fn (Game $game): int => (int) $game->bracket_match);
    }

    /**
     * @return array<int, array{int, int|null}>
     */
    private function firstRoundPairs(Competition $competition): array
    {
        return $this->firstRoundGames($this->bracket($competition))
            ->map(fn (Game $game): array => [
                (int) $game->entry1_id,
                $game->entry2_id === null ? null : (int) $game->entry2_id,
            ])
            ->all();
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

    /**
     * @return list<array<string, mixed>>
     */
    private function bracketGamesSnapshot(Bracket $bracket): array
    {
        return Game::query()
            ->where('bracket_id', $bracket->id)
            ->orderBy('id')
            ->get(['id', 'bracket_round', 'bracket_match', 'entry1_id', 'entry2_id', 'winner_entry_id', 'status'])
            ->map(fn (Game $game): array => [
                $game->id,
                $game->bracket_round,
                $game->bracket_match,
                $game->entry1_id,
                $game->entry2_id,
                $game->winner_entry_id,
                $game->status?->value,
            ])
            ->all();
    }

    /**
     * @param  array<int, array{string, int}>  $expected  entryId => [grupo, posición]
     */
    private function assertOrigins(Bracket $bracket, array $expected): void
    {
        $origins = BracketEntryOrigin::query()
            ->where('bracket_id', $bracket->id)
            ->get()
            ->mapWithKeys(fn (BracketEntryOrigin $origin): array => [
                (int) $origin->competition_entry_id => [(string) $origin->group_name, (int) $origin->group_position],
            ])
            ->all();

        ksort($origins);
        ksort($expected);

        $this->assertSame($expected, $origins);
    }

    /**
     * Grupos "Grupo <letra>" con $size inscripciones; las últimas
     * $inactive[letra] quedan descalificadas antes del round robin y las
     * activas lo juegan en orden de inscripción (la primera gana todo).
     *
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
