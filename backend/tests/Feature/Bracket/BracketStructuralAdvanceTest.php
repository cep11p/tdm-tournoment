<?php

namespace Tests\Feature\Bracket;

use App\Actions\TeamTie\DeleteTeamTieWithRubbersAction;
use App\Enums\AuditAction;
use App\Enums\BracketGamePurpose;
use App\Enums\CompetitionFormat;
use App\Enums\GameStatus;
use App\Enums\TeamTieStatus;
use App\Enums\ThirdPlaceMode;
use App\Models\Bracket;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\Game;
use App\Models\Group;
use App\Models\TeamTie;
use App\Support\Bracket\BracketSupport;
use Illuminate\Support\Collection;
use PHPUnit\Framework\Attributes\DataProvider;
use Spatie\Activitylog\Models\Activity;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

/**
 * Etapa 2B.2a: el avance entre rondas respeta la geometría de la llave. El
 * partido d de la ronda siguiente enfrenta al ganador del partido 2d-1 (lado 1)
 * con el del partido 2d (lado 2), con los números de partido estructurales y
 * sin compactar una lista de ganadores. Con llaves completas el resultado es
 * idéntico al avance anterior; una ronda con partidos estructuralmente
 * faltantes o con numeración inconsistente se rechaza sin persistir nada.
 */
class BracketStructuralAdvanceTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    // A. Llaves completas -------------------------------------------------

    /**
     * @return array<string, array{int}>
     */
    public static function completeBracketSizes(): array
    {
        return [
            'dos posiciones' => [2],
            'cuatro posiciones' => [4],
            'ocho posiciones' => [8],
            'dieciséis posiciones' => [16],
            'treinta y dos posiciones' => [32],
        ];
    }

    #[DataProvider('completeBracketSizes')]
    public function test_complete_direct_bracket_advances_by_structure_through_final(int $size): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $context->registerPlayers($competition, $context->createPlayers($size));
        $context->createBracket($competition)->assertCreated();
        $bracket = $this->bracket($competition);

        $this->playThroughFinal($context, $bracket, team: false);

        $finalRound = (int) log($size, 2);
        $this->assertSame($finalRound, (int) Game::query()->where('bracket_id', $bracket->id)->mainBracket()->max('bracket_round'));
        $this->assertSame($size - 1, Game::query()->where('bracket_id', $bracket->id)->mainBracket()->count());

        $context->generateBracketNextRound($bracket)
            ->assertStatus(422)
            ->assertJsonPath('errors.bracket.0', 'El cuadro eliminatorio ya finalizó.');
    }

    public function test_round_advanced_audit_keeps_counts_for_complete_bracket(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $context->registerPlayers($competition, $context->createPlayers(8));
        $context->createBracket($competition)->assertCreated();
        $bracket = $this->bracket($competition);

        $this->finishRound($bracket, 1, team: false);
        $context->generateBracketNextRound($bracket)->assertCreated();

        $activity = Activity::query()->where('description', AuditAction::BRACKET_ROUND_ADVANCED->value)->sole();
        $this->assertSame(1, data_get($activity->properties, 'summary.source_round'));
        $this->assertSame(2, data_get($activity->properties, 'summary.generated_round'));
        $this->assertSame(2, data_get($activity->properties, 'summary.games_created'));
        $this->assertSame(4, data_get($activity->properties, 'summary.players_advanced'));
        $this->assertSame(1, data_get($activity->properties, 'old.current_round'));
        $this->assertSame(2, data_get($activity->properties, 'new.generated_round'));
    }

    // B. BYE existentes ---------------------------------------------------

    public function test_structural_byes_advance_to_their_original_positions(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $context->registerPlayers($competition, $context->createPlayers(6));
        $context->createBracket($competition)->assertCreated();
        $bracket = $this->bracket($competition);
        $seeds = $competition->entries()->orderBy('id')->pluck('id')->map(fn ($id): int => (int) $id)->all();

        // Llave de 8: P1 1-BYE, P2 4-5, P3 2-BYE, P4 3-6.
        $firstRound = $this->roundMatches($bracket, 1, team: false);
        $this->assertTrue($firstRound[1]->is_bye);
        $this->assertTrue($firstRound[3]->is_bye);

        $this->finishRound($bracket, 1, team: false);
        $context->generateBracketNextRound($bracket)->assertCreated();

        $this->assertStructuralAdvance($bracket, 1, team: false);
        $semifinals = $this->roundMatches($bracket, 2, team: false);
        $this->assertSame([$seeds[0], $seeds[4]], $this->sides($semifinals[1]));
        $this->assertSame([$seeds[1], $seeds[5]], $this->sides($semifinals[2]));
    }

    public function test_vacancy_byes_from_two_qualifiers_advance_through_final(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        // Grupo B queda con un solo activo: su 2.º cupo es vacante y el
        // partido 3 (C1 vs B2) pasa a ser BYE de C1.
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['B' => 2]);

        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $bracket = $this->bracket($competition);

        $firstRound = $this->roundMatches($bracket, 1, team: false);
        $this->assertSame([3], $firstRound->filter(fn (Game $game): bool => (bool) $game->is_bye)->keys()->all());
        $this->assertSame($groups['C'][0]->id, (int) $firstRound[3]->entry1_id);

        $this->playThroughFinal($context, $bracket, team: false);
    }

    // C. Orden de recuperación -------------------------------------------

    public function test_pairings_do_not_depend_on_record_insertion_order(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $context->registerPlayers($competition, $context->createPlayers(8));
        $context->createBracket($competition)->assertCreated();
        $bracket = $this->bracket($competition);
        $this->finishRound($bracket, 1, team: false);

        // Se recrean los partidos en orden inverso: los ids quedan invertidos
        // respecto del número de partido.
        foreach ($this->roundMatches($bracket, 1, team: false)->sortKeysDesc() as $game) {
            $copy = $game->replicate();
            $game->delete();
            $copy->save();
        }

        $idsByMatch = Game::query()->where('bracket_id', $bracket->id)->orderBy('id')->pluck('bracket_match')->map(fn ($n): int => (int) $n)->all();
        $this->assertSame([4, 3, 2, 1], $idsByMatch);

        $expected = $this->roundMatches($bracket, 1, team: false)->map(fn (Game $game): int => (int) $game->winner_entry_id);

        $context->generateBracketNextRound($bracket)->assertCreated();

        $semifinals = $this->roundMatches($bracket, 2, team: false);
        $this->assertSame([$expected[1], $expected[2]], $this->sides($semifinals[1]));
        $this->assertSame([$expected[3], $expected[4]], $this->sides($semifinals[2]));
    }

    // D. Integridad -------------------------------------------------------

    public function test_rejects_when_two_structural_matches_are_missing_instead_of_compacting_winners(): void
    {
        // Antes: con P2 y P3 ausentes, los ganadores de P1 y P4 se compactaban
        // y se creaba una "Final" que la llave no prevé.
        $context = $this->tournamentContext();
        $bracket = $this->directBracketWithFinishedFirstRound($context, 8);
        // Selección por número de partido (bracket_match), no por id: en una
        // colección Eloquent only() filtra por clave primaria.
        $missing = $this->roundMatches($bracket, 1, team: false)
            ->filter(fn (Game $game): bool => in_array((int) $game->bracket_match, [2, 3], true));

        $this->assertSame([2, 3], $missing->map(fn (Game $game): int => (int) $game->bracket_match)->values()->all());
        $missing->each->delete();

        $this->assertRejectedWithoutChanges(
            $context,
            $bracket,
            'Falta el partido 2 de la ronda actual del cuadro eliminatorio.',
        );
    }

    public function test_rejects_when_last_structural_match_is_missing(): void
    {
        $context = $this->tournamentContext();
        $bracket = $this->directBracketWithFinishedFirstRound($context, 8);
        $this->roundMatches($bracket, 1, team: false)[4]->delete();

        $this->assertRejectedWithoutChanges(
            $context,
            $bracket,
            'Falta el partido 4 de la ronda actual del cuadro eliminatorio.',
        );
    }

    public function test_rejects_when_a_match_is_pending(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $context->registerPlayers($competition, $context->createPlayers(8));
        $context->createBracket($competition)->assertCreated();
        $bracket = $this->bracket($competition);
        $this->finishRound($bracket, 1, team: false, except: [3]);

        $this->assertRejectedWithoutChanges(
            $context,
            $bracket,
            'La ronda actual todavía tiene partidos sin finalizar.',
        );
    }

    public function test_rejects_when_a_finished_match_has_no_winner(): void
    {
        $context = $this->tournamentContext();
        $bracket = $this->directBracketWithFinishedFirstRound($context, 8);
        $this->roundMatches($bracket, 1, team: false)[2]->update(['winner_entry_id' => null]);

        $this->assertRejectedWithoutChanges(
            $context,
            $bracket,
            'La ronda actual todavía tiene partidos sin finalizar.',
        );
    }

    public function test_rejects_duplicated_match_number(): void
    {
        $context = $this->tournamentContext();
        $bracket = $this->directBracketWithFinishedFirstRound($context, 8);
        $this->roundMatches($bracket, 1, team: false)[4]->update(['bracket_match' => 3]);

        $this->assertRejectedWithoutChanges(
            $context,
            $bracket,
            'La numeración de la ronda actual es inconsistente con la estructura del cuadro eliminatorio (partido 3).',
        );
    }

    public function test_rejects_match_number_outside_the_structure(): void
    {
        $context = $this->tournamentContext();
        $bracket = $this->directBracketWithFinishedFirstRound($context, 8);
        $this->roundMatches($bracket, 1, team: false)[4]->update(['bracket_match' => 5]);

        $this->assertRejectedWithoutChanges(
            $context,
            $bracket,
            'La numeración de la ronda actual es inconsistente con la estructura del cuadro eliminatorio (partido 5).',
        );
    }

    public function test_rejects_round_that_does_not_exist_in_the_structure(): void
    {
        $context = $this->tournamentContext();
        $bracket = $this->directBracketWithFinishedFirstRound($context, 4);
        Game::query()->where('bracket_id', $bracket->id)->update(['bracket_round' => 3]);

        $this->assertRejectedWithoutChanges(
            $context,
            $bracket,
            'La ronda actual no corresponde a la estructura del cuadro eliminatorio.',
            sourceRound: 3,
        );
    }

    // H. Atomicidad -------------------------------------------------------

    public function test_failure_while_persisting_the_round_rolls_back_every_created_match(): void
    {
        $context = $this->tournamentContext();
        $bracket = $this->directBracketWithFinishedFirstRound($context, 8);
        $firstRound = $this->roundMatches($bracket, 1, team: false);

        // P4 queda con el mismo ganador que P3: la semifinal 1 se crea y la 2
        // falla por enfrentar a la misma inscripción.
        $repeatedWinner = (int) $firstRound[3]->winner_entry_id;
        $firstRound[4]->update(['entry1_id' => $repeatedWinner, 'winner_entry_id' => $repeatedWinner]);

        $this->assertSame((int) $firstRound[4]->entry1_id, $repeatedWinner);

        $context->generateBracketNextRound($bracket)
            ->assertStatus(422)
            ->assertJsonPath('errors.entry2_id.0', 'Un partido no puede enfrentar a la misma participación.');

        $this->assertSame(0, Game::query()->where('bracket_id', $bracket->id)->where('bracket_round', 2)->count());
        $this->assertSame(0, Activity::query()->where('description', AuditAction::BRACKET_ROUND_ADVANCED->value)->count());
    }

    // E. Estrategias ------------------------------------------------------

    public function test_two_qualifiers_complete_bracket_advances_by_structure(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3);

        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $bracket = $this->bracket($competition);
        $this->assertSame(8, (int) $bracket->bracket_size);

        $this->playThroughFinal($context, $bracket, team: false);
    }

    public function test_three_qualifiers_template_advances_by_structure(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C'], 3);

        $context->createBracket($competition, qualifiedPerGroup: 3)->assertCreated();
        $bracket = $this->bracket($competition);
        $this->assertSame(16, (int) $bracket->bracket_size);
        $this->assertSame(7, (int) $bracket->byes_count);

        $this->playThroughFinal($context, $bracket, team: false);
    }

    public function test_play_in_round_advances_by_structure(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $letters = array_map(fn (int $index): string => 'G'.str_pad((string) $index, 2, '0', STR_PAD_LEFT), range(1, 16));
        $this->createGroupPhase($context, $competition, $letters, 3);

        $context->createBracket($competition, qualifiedPerGroup: 3)->assertCreated();
        $bracket = $this->bracket($competition);
        $this->assertSame(64, (int) $bracket->bracket_size);

        $firstRound = $this->roundMatches($bracket, 1, team: false);
        $this->assertCount(32, $firstRound);
        $this->assertTrue($firstRound->every(fn (Game $game): bool => $game->round === BracketSupport::PLAY_IN_ROUND_LABEL));
        // Impares: BYE de primeros; pares: partido de la ronda clasificatoria.
        $this->assertTrue($firstRound->every(fn (Game $game, int $number): bool => $game->is_bye === ($number % 2 === 1)));

        $this->playThroughFinal($context, $bracket, team: false);
    }

    public function test_three_qualifiers_direct_assembly_advances_by_structure(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        // Dos grupos: sin plantilla ni ronda clasificatoria, armado directo.
        $this->createGroupPhase($context, $competition, ['A', 'B'], 3);

        $context->createBracket($competition, qualifiedPerGroup: 3)->assertCreated();
        $bracket = $this->bracket($competition);
        $this->assertSame(8, (int) $bracket->bracket_size);
        $this->assertSame(2, (int) $bracket->byes_count);

        $this->playThroughFinal($context, $bracket, team: false);
    }

    public function test_one_qualifier_global_seeding_advances_by_structure(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D', 'E', 'F'], 2);

        $context->createBracket($competition, qualifiedPerGroup: 1)->assertCreated();
        $bracket = $this->bracket($competition);
        $this->assertSame(8, (int) $bracket->bracket_size);

        $this->playThroughFinal($context, $bracket, team: false);
    }

    // F. Modalidades ------------------------------------------------------

    public function test_doubles_bracket_advances_by_structure(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createDoublesKnockoutDirectCompetition();
        $players = $context->createPlayers(16);
        $context->registerPairs($competition, array_chunk($players, 2));
        $context->createBracket($competition)->assertCreated();
        $bracket = $this->bracket($competition);

        $this->playThroughFinal($context, $bracket, team: false);
    }

    public function test_team_bracket_advances_by_structure(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createTeamCompetition(4, format: CompetitionFormat::KnockoutDirect);
        $context->registerTeams($competition, 8, 4);
        $context->createBracket($competition)->assertCreated();
        $bracket = $this->bracket($competition);

        $this->playThroughFinal($context, $bracket, team: true);
    }

    public function test_team_bracket_with_byes_advances_by_structure(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createTeamCompetition(4, format: CompetitionFormat::KnockoutDirect);
        $entries = $context->registerTeams($competition, 6, 4);
        $context->createBracket($competition)->assertCreated();
        $bracket = $this->bracket($competition);

        $this->finishRound($bracket, 1, team: true);
        $context->generateBracketNextRound($bracket)->assertCreated();

        $this->assertStructuralAdvance($bracket, 1, team: true);
        $semifinals = $this->roundMatches($bracket, 2, team: true);
        $this->assertSame((int) $entries[0]->id, (int) $semifinals[1]->entry1_id);
        $this->assertSame((int) $entries[1]->id, (int) $semifinals[2]->entry1_id);
    }

    public function test_team_bracket_rejects_missing_structural_team_tie_atomically(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createTeamCompetition(4, format: CompetitionFormat::KnockoutDirect);
        $context->registerTeams($competition, 8, 4);
        $context->createBracket($competition)->assertCreated();
        $bracket = $this->bracket($competition);
        $this->finishRound($bracket, 1, team: true);

        app(DeleteTeamTieWithRubbersAction::class)($this->roundMatches($bracket, 1, team: true)[2]);
        $teamTiesBefore = TeamTie::query()->count();
        $gamesBefore = Game::query()->count();

        $context->generateBracketNextRound($bracket)
            ->assertStatus(422)
            ->assertJsonPath('errors.bracket.0', 'Falta el enfrentamiento 2 de la ronda actual del cuadro eliminatorio.');

        $this->assertSame($teamTiesBefore, TeamTie::query()->count());
        $this->assertSame($gamesBefore, Game::query()->count());
        $this->assertSame(0, Activity::query()->where('description', AuditAction::BRACKET_ROUND_ADVANCED->value)->count());
    }

    // G. Tercer puesto ----------------------------------------------------

    public function test_playoff_third_place_keeps_semifinal_losers_in_match_order(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $competition->update(['third_place_mode' => ThirdPlaceMode::Playoff]);
        $context->registerPlayers($competition, $context->createPlayers(8));
        $context->createBracket($competition)->assertCreated();
        $bracket = $this->bracket($competition);

        $this->finishRound($bracket, 1, team: false);
        $context->generateBracketNextRound($bracket)->assertCreated();
        $this->assertNull(Game::query()->where('bracket_id', $bracket->id)->where('bracket_purpose', BracketGamePurpose::ThirdPlace)->first());

        $this->finishRound($bracket, 2, team: false);
        $context->generateBracketNextRound($bracket)->assertCreated();
        $this->assertStructuralAdvance($bracket, 2, team: false);

        $semifinals = $this->roundMatches($bracket, 2, team: false);
        $losers = $semifinals->map(fn (Game $game): int => (int) ($game->winner_entry_id === $game->entry1_id ? $game->entry2_id : $game->entry1_id));
        $thirdPlace = Game::query()->where('bracket_id', $bracket->id)->where('bracket_purpose', BracketGamePurpose::ThirdPlace)->sole();

        $this->assertSame([$losers[1], $losers[2]], $this->sides($thirdPlace));
        $this->assertSame('Tercer puesto', $thirdPlace->round);
        $this->assertNull($thirdPlace->bracket_round);
        $this->assertSame(1, (int) $thirdPlace->bracket_match);
        $this->assertSame(1, $this->roundMatches($bracket, 3, team: false)->count());
    }

    // Helpers --------------------------------------------------------------

    /**
     * Juega cada ronda (gana el lado 1 en partidos impares y el lado 2 en
     * pares), genera la siguiente y verifica la geometría hasta la final.
     */
    private function playThroughFinal(TournamentTestContext $context, Bracket $bracket, bool $team): void
    {
        $bracketSize = (int) $bracket->bracket_size;
        $finalRound = (int) log($bracketSize, 2);

        for ($round = 1; $round < $finalRound; $round++) {
            $this->assertCount(intdiv($bracketSize, 2 ** $round), $this->roundMatches($bracket, $round, $team));

            $this->finishRound($bracket, $round, $team);
            $context->generateBracketNextRound($bracket)->assertCreated();

            $this->assertStructuralAdvance($bracket, $round, $team);
        }

        $this->finishRound($bracket, $finalRound, $team);
    }

    /**
     * El partido d de la ronda siguiente = ganador de 2d-1 vs ganador de 2d,
     * idéntico a enfrentar de a pares la lista de ganadores ordenada por
     * número de partido (comportamiento anterior con rondas completas).
     */
    private function assertStructuralAdvance(Bracket $bracket, int $sourceRound, bool $team): void
    {
        $sources = $this->roundMatches($bracket, $sourceRound, $team);
        $targets = $this->roundMatches($bracket, $sourceRound + 1, $team);
        $expectedCount = intdiv($sources->count(), 2);
        $expectedLabel = BracketSupport::roundLabelFor($sources->count());

        $this->assertSame(range(1, $sources->count()), $sources->keys()->all());
        $this->assertSame(range(1, $expectedCount), $targets->keys()->all());

        $legacyWinners = $sources->sortKeys()->pluck('winner_entry_id')->map(fn ($id): int => (int) $id)->values()->all();

        foreach ($targets as $number => $target) {
            $structural = [
                (int) $sources[(2 * $number) - 1]->winner_entry_id,
                (int) $sources[2 * $number]->winner_entry_id,
            ];

            $this->assertSame($structural, $this->sides($target));
            $this->assertSame([$legacyWinners[($number - 1) * 2], $legacyWinners[(($number - 1) * 2) + 1]], $structural);
            $this->assertSame($expectedLabel, $target->round);
            $this->assertFalse((bool) $target->is_bye);
        }
    }

    /**
     * @return Collection<int, Game|TeamTie>
     */
    private function roundMatches(Bracket $bracket, int $round, bool $team): Collection
    {
        $query = $team ? TeamTie::query() : Game::query();

        return $query
            ->where('bracket_id', $bracket->id)
            ->mainBracket()
            ->where('bracket_round', $round)
            ->get()
            ->keyBy(fn (Game|TeamTie $match): int => (int) $match->bracket_match)
            ->sortKeys();
    }

    /**
     * @param  list<int>  $except
     */
    private function finishRound(Bracket $bracket, int $round, bool $team, array $except = []): void
    {
        foreach ($this->roundMatches($bracket, $round, $team) as $number => $match) {
            if ($match->is_bye || in_array($number, $except, true)) {
                continue;
            }

            $match->update([
                'status' => $team ? TeamTieStatus::Finished : GameStatus::Finished,
                'winner_entry_id' => $number % 2 === 1 ? $match->entry1_id : $match->entry2_id,
                'finished_at' => now(),
            ]);
        }
    }

    /**
     * @return array{0: int, 1: int}
     */
    private function sides(Game|TeamTie $match): array
    {
        return [(int) $match->entry1_id, (int) $match->entry2_id];
    }

    private function directBracketWithFinishedFirstRound(TournamentTestContext $context, int $size): Bracket
    {
        $competition = $context->createKnockoutDirectCompetition();
        $context->registerPlayers($competition, $context->createPlayers($size));
        $context->createBracket($competition)->assertCreated();
        $bracket = $this->bracket($competition);
        $this->finishRound($bracket, 1, team: false);

        return $bracket;
    }

    private function assertRejectedWithoutChanges(
        TournamentTestContext $context,
        Bracket $bracket,
        string $message,
        int $sourceRound = 1,
    ): void {
        $gamesBefore = Game::query()->count();

        $context->generateBracketNextRound($bracket)
            ->assertStatus(422)
            ->assertJsonPath('errors.bracket.0', $message);

        $this->assertSame($gamesBefore, Game::query()->count());
        $this->assertSame(0, Game::query()->where('bracket_id', $bracket->id)->where('bracket_round', '>', $sourceRound)->count());
        $this->assertSame(0, Activity::query()->where('description', AuditAction::BRACKET_ROUND_ADVANCED->value)->count());
    }

    private function bracket(Competition $competition): Bracket
    {
        return Bracket::query()->where('competition_id', $competition->id)->sole();
    }

    /**
     * Fase de grupos con inscripciones individuales ordenadas por posición
     * final dentro de cada grupo; las últimas `inactive[letra]` se
     * descalifican antes de generar los partidos.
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
    ): array {
        $players = $context->createPlayers(count($letters) * $size);
        $entriesByGroup = [];

        foreach ($letters as $groupIndex => $letter) {
            $entries = [];

            for ($index = 0; $index < $size; $index++) {
                $entries[] = $context->registerPlayer($competition, $players[($groupIndex * $size) + $index]);
            }

            $group = $context->createGroupWithEntries($competition, $entries, 'Grupo '.$letter);
            $inactiveCount = $inactive[$letter] ?? 0;

            foreach (array_slice($entries, $size - $inactiveCount) as $entry) {
                $this->postJson($context->apiUrl("groups/{$group->id}/player-status"), [
                    'competition_entry_id' => $entry->id,
                    'status' => 'disqualified',
                ])->assertCreated();
            }

            $active = array_slice($entries, 0, $size - $inactiveCount);

            if (count($active) >= 2) {
                $context->generateRoundRobin($group)->assertCreated();
                $this->finishInRankOrder($context, $group, $active);
            }

            $entriesByGroup[$letter] = $entries;
        }

        return $entriesByGroup;
    }

    /**
     * @param  list<CompetitionEntry>  $entriesInRankOrder
     */
    private function finishInRankOrder(TournamentTestContext $context, Group $group, array $entriesInRankOrder): void
    {
        $rank = array_flip(array_map(fn (CompetitionEntry $entry): int => $entry->id, $entriesInRankOrder));

        foreach ($group->games()->get() as $game) {
            $winnerEntryId = $rank[(int) $game->entry1_id] < $rank[(int) $game->entry2_id]
                ? (int) $game->entry1_id
                : (int) $game->entry2_id;

            $context->finishGameByEntry($game, $winnerEntryId);
        }
    }
}
