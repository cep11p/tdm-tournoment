<?php

namespace Tests\Feature\Bracket;

use App\Enums\AuditAction;
use App\Enums\GameStatus;
use App\Enums\TeamTieModality;
use App\Enums\TeamTieStatus;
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
use Illuminate\Support\Collection;
use Spatie\Activitylog\Models\Activity;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

/**
 * Dos clasificados por grupo con cupos vacantes: la llave conserva las dos
 * posiciones de cada grupo real, los cruces y los números de partido. Un cruce
 * con un solo participante es un BYE; uno con los dos cupos vacantes queda como
 * cruce vacío (BracketEmptyMatch), sin partido.
 */
class BracketTwoQualifierVacanciesTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    // CASO 1
    public function test_two_complete_groups_keep_existing_crosses_without_byes(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B'], 3);
        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 2)
            ->assertCreated()
            ->assertJsonPath('data.bracket_size', 4)
            ->assertJsonPath('data.byes_count', 0);

        $this->assertSame([
            1 => [$groups['A'][0]->id, $groups['B'][1]->id],
            2 => [$groups['B'][0]->id, $groups['A'][1]->id],
        ], $this->firstRoundPairs($competition));
        $this->assertSame(0, $this->byeGames($competition)->count());
        $this->assertBracketAudit($competition, qualifiedPlayers: 4, bracketSize: 4, byesCount: 0, gamesCreated: 2);
    }

    // CASO 2
    public function test_two_groups_with_one_qualifier_in_a_group_produce_one_bye(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B'], 3, inactive: ['B' => 2]);
        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();

        // Prevista: P1 A1 vs B2, P2 B1 vs A2. B2 queda vacante.
        $this->assertSame([
            1 => [$groups['A'][0]->id, null],
            2 => [$groups['B'][0]->id, $groups['A'][1]->id],
        ], $this->firstRoundPairs($competition));
        $this->assertBracketShape($competition, bracketSize: 4, byes: 1, realGames: 1);
        $this->assertByeGamesAreClean($competition);
        $this->assertOrigins($competition, [
            $groups['A'][0]->id => ['Grupo A', 1],
            $groups['A'][1]->id => ['Grupo A', 2],
            $groups['B'][0]->id => ['Grupo B', 1],
        ]);
        $this->assertBracketAudit($competition, qualifiedPlayers: 3, bracketSize: 4, byesCount: 1, gamesCreated: 2);
    }

    // CASO 3: el Grupo B jugó su fixture y después quedó completamente descalificado.
    public function test_two_groups_with_one_empty_group_keep_four_positions_and_allow_same_group_final(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B'], 3, inactiveAfterGames: ['B' => 3]);
        [$a1, $a2] = [$groups['A'][0], $groups['A'][1]];
        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();

        // P1 A1 vs BYE; P2 BYE vs A2 (A2 pasa al lado 1 y conserva el partido 2).
        $this->assertSame([
            1 => [$a1->id, null],
            2 => [$a2->id, null],
        ], $this->firstRoundPairs($competition));
        $this->assertBracketShape($competition, bracketSize: 4, byes: 2, realGames: 0);
        $this->assertByeGamesAreClean($competition);
        $this->assertSame(
            [$a1->id, $a2->id],
            $this->byeGames($competition)->pluck('winner_entry_id')->map(fn ($id): int => (int) $id)->all(),
        );
        $this->assertOrigins($competition, [
            $a1->id => ['Grupo A', 1],
            $a2->id => ['Grupo A', 2],
        ]);
        $this->assertBracketAudit($competition, qualifiedPlayers: 2, bracketSize: 4, byesCount: 2, gamesCreated: 2);

        $bracket = $this->bracket($competition);
        $context->generateBracketNextRound($bracket)->assertCreated();

        $final = $context->bracketGamesForRound($bracket, 2)->sole();
        $this->assertSame('Final', $final->round);
        $this->assertSame(1, (int) $final->bracket_match);
        $this->assertSame([$a1->id, $a2->id], [(int) $final->entry1_id, (int) $final->entry2_id]);
        $this->assertFalse((bool) $final->is_bye);

        $context->finishGameByEntryViaApi($final, $a2->id)->assertOk();

        $final->refresh();
        $this->assertSame(GameStatus::Finished, $final->status);
        $this->assertSame($a2->id, (int) $final->winner_entry_id);
        $context->generateBracketNextRound($bracket)
            ->assertUnprocessable()
            ->assertJsonPath('errors.bracket.0', 'El cuadro eliminatorio ya finalizó.');
    }

    // CASO 3 (grupo vaciado antes de su fixture): misma llave y misma final.
    public function test_group_emptied_before_its_fixture_keeps_positions_and_generates_same_group_final(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B'], 3, inactive: ['B' => 3]);
        [$a1, $a2] = [$groups['A'][0], $groups['A'][1]];

        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();

        $this->assertSame([1 => [$a1->id, null], 2 => [$a2->id, null]], $this->firstRoundPairs($competition));
        $this->assertBracketShape($competition, bracketSize: 4, byes: 2, realGames: 0);

        $bracket = $this->bracket($competition);
        $context->generateBracketNextRound($bracket)->assertCreated();

        $final = $context->bracketGamesForRound($bracket, 2)->sole();
        $this->assertSame([$a1->id, $a2->id], [(int) $final->entry1_id, (int) $final->entry2_id]);
    }

    // CASO 4
    public function test_four_groups_with_one_vacant_slot_produce_one_bye_and_three_games(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['C' => 2]);

        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();

        // Prevista: A1-D2, B1-C2, C1-B2, D1-A2. C2 queda vacante.
        $this->assertSame([
            1 => [$groups['A'][0]->id, $groups['D'][1]->id],
            2 => [$groups['B'][0]->id, null],
            3 => [$groups['C'][0]->id, $groups['B'][1]->id],
            4 => [$groups['D'][0]->id, $groups['A'][1]->id],
        ], $this->firstRoundPairs($competition));
        $this->assertBracketShape($competition, bracketSize: 8, byes: 1, realGames: 3);
        $this->assertSame('Cuartos de final', $this->bracketGames($competition)->first()->round);
        $this->assertByeGamesAreClean($competition);
    }

    // CASO 5
    public function test_four_groups_with_one_empty_group_produce_two_byes_and_two_games(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['C' => 3]);
        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();

        $this->assertSame([
            1 => [$groups['A'][0]->id, $groups['D'][1]->id],
            2 => [$groups['B'][0]->id, null],
            3 => [$groups['B'][1]->id, null],
            4 => [$groups['D'][0]->id, $groups['A'][1]->id],
        ], $this->firstRoundPairs($competition));
        $this->assertBracketShape($competition, bracketSize: 8, byes: 2, realGames: 2);
        $this->assertByeGamesAreClean($competition);
        $this->assertBracketAudit($competition, qualifiedPlayers: 6, bracketSize: 8, byesCount: 2, gamesCreated: 4);
    }

    // CASO 6
    public function test_several_partially_covered_groups_produce_every_bye(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['B' => 2, 'D' => 2]);

        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();

        $this->assertSame([
            1 => [$groups['A'][0]->id, null],
            2 => [$groups['B'][0]->id, $groups['C'][1]->id],
            3 => [$groups['C'][0]->id, null],
            4 => [$groups['D'][0]->id, $groups['A'][1]->id],
        ], $this->firstRoundPairs($competition));
        $this->assertBracketShape($competition, bracketSize: 8, byes: 2, realGames: 2);
        $this->assertByeGamesAreClean($competition);
    }

    // CASO 7
    public function test_vacant_side_one_moves_side_two_participant_to_side_one_without_changing_match(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['A' => 3]);
        $d2 = $groups['D'][1];

        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();

        // Prevista: P1 A1 vs D2. A1 vacante: D2 ocupa el lado 1 del mismo partido 1.
        $this->assertSame([
            1 => [$d2->id, null],
            2 => [$groups['B'][0]->id, $groups['C'][1]->id],
            3 => [$groups['C'][0]->id, $groups['B'][1]->id],
            4 => [$groups['D'][0]->id, null],
        ], $this->firstRoundPairs($competition));

        $bye = $this->bracketGames($competition)->firstWhere('bracket_match', 1);
        $this->assertTrue((bool) $bye->is_bye);
        $this->assertSame(1, (int) $bye->bracket_round);
        $this->assertSame($d2->id, (int) $bye->winner_entry_id);
        $this->assertByeGamesAreClean($competition);
        $this->assertSame(
            ['Grupo D', 2],
            $this->originFor($competition, $d2->id),
        );
    }

    // CASO 8
    public function test_cross_with_both_sides_vacant_is_persisted_as_an_empty_match(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['A' => 3, 'D' => 2]);
        $groupGamesBefore = $this->groupGamesSnapshot($competition);
        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 2)
            ->assertCreated()
            ->assertJsonPath('data.bracket_size', 8)
            ->assertJsonPath('data.byes_count', 1)
            ->assertJsonPath('data.empty_matches', [['bracket_round' => 1, 'bracket_match' => 1]]);

        // P1 (1° A vs 2° D) queda vacío; P4 (1° D vs 2° A) es BYE de D1.
        $this->assertSame([
            2 => [$groups['B'][0]->id, $groups['C'][1]->id],
            3 => [$groups['C'][0]->id, $groups['B'][1]->id],
            4 => [$groups['D'][0]->id, null],
        ], $this->firstRoundPairs($competition));
        $this->assertSame(
            [[1, 1]],
            BracketEmptyMatch::query()
                ->where('bracket_id', $this->bracket($competition)->id)
                ->get()
                ->map(fn (BracketEmptyMatch $empty): array => [(int) $empty->bracket_round, (int) $empty->bracket_match])
                ->all(),
        );
        $this->assertByeGamesAreClean($competition);
        $this->assertBracketAudit($competition, qualifiedPlayers: 5, bracketSize: 8, byesCount: 1, gamesCreated: 3);
        $this->assertSame(1, data_get($this->bracketCreatedActivity()->properties, 'summary.empty_matches_count'));
        $this->assertSame($groupGamesBefore, $this->groupGamesSnapshot($competition));
    }

    // CASO 9
    public function test_fewer_than_two_effective_qualifiers_keep_existing_rejection(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B'], 3, inactive: ['A' => 2, 'B' => 3]);

        $context->createBracket($competition, qualifiedPerGroup: 2)
            ->assertUnprocessable()
            ->assertJsonPath(
                'errors.qualified_per_group.0',
                'Se requieren al menos 2 clasificados para generar el cuadro eliminatorio.',
            );

        $this->assertSame(0, Bracket::query()->where('competition_id', $competition->id)->count());
        $this->assertSame(0, BracketEntryOrigin::query()->count());
    }

    // CASO 10
    public function test_next_round_follows_original_structure_after_byes(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['C' => 2]);

        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $bracket = $this->bracket($competition);

        // P1 A1-D2, P2 B1-BYE, P3 C1-B2, P4 D1-A2. Ganan D2, C1 y A2.
        $winners = [1 => $groups['D'][1]->id, 3 => $groups['C'][0]->id, 4 => $groups['A'][1]->id];

        foreach ($context->bracketGamesForRound($bracket, 1) as $game) {
            if (! $game->is_bye) {
                $context->finishGameByEntryViaApi($game, $winners[(int) $game->bracket_match])->assertOk();
            }
        }

        $context->generateBracketNextRound($bracket)->assertCreated();

        $semifinals = $context->bracketGamesForRound($bracket, 2);
        $this->assertSame([
            1 => [$groups['D'][1]->id, $groups['B'][0]->id],
            2 => [$groups['C'][0]->id, $groups['A'][1]->id],
        ], $semifinals->mapWithKeys(fn (Game $game): array => [
            (int) $game->bracket_match => [(int) $game->entry1_id, (int) $game->entry2_id],
        ])->all());
        $this->assertTrue($semifinals->every(fn (Game $game): bool => $game->round === 'Semifinal' && ! $game->is_bye));
    }

    // CASO 11
    public function test_absences_that_leave_enough_eligible_participants_do_not_create_byes(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B'], 3, inactive: ['A' => 1, 'B' => 1]);

        $context->createBracket($competition, qualifiedPerGroup: 2)
            ->assertCreated()
            ->assertJsonPath('data.byes_count', 0);

        $this->assertSame([
            1 => [$groups['A'][0]->id, $groups['B'][1]->id],
            2 => [$groups['B'][0]->id, $groups['A'][1]->id],
        ], $this->firstRoundPairs($competition));
        $this->assertBracketShape($competition, bracketSize: 4, byes: 0, realGames: 2);
    }

    // CASO 13 (dobles)
    public function test_doubles_competition_uses_the_same_vacancy_rules(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createDoublesCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B'], 3, inactive: ['B' => 2], doubles: true);

        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();

        $this->assertSame([
            1 => [$groups['A'][0]->id, null],
            2 => [$groups['B'][0]->id, $groups['A'][1]->id],
        ], $this->firstRoundPairs($competition));
        $this->assertBracketShape($competition, bracketSize: 4, byes: 1, realGames: 1);
        $this->assertByeGamesAreClean($competition);
        $this->assertOrigins($competition, [
            $groups['A'][0]->id => ['Grupo A', 1],
            $groups['A'][1]->id => ['Grupo A', 2],
            $groups['B'][0]->id => ['Grupo B', 1],
        ]);
    }

    // CASO 13 (equipos)
    public function test_team_competition_uses_team_tie_byes_and_reaches_the_same_group_final(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createTeamCompetition(4);
        $entries = $context->registerTeams($competition, 4, 4);
        [$a1, $a2] = [$entries[0], $entries[1]];
        $groupA = $context->createGroupWithEntries($competition, [$a1, $a2], 'Grupo A');
        $groupB = $context->createGroupWithEntries($competition, [$entries[2], $entries[3]], 'Grupo B');
        $this->markInactive($context, $groupB, $entries[2]);
        $this->markInactive($context, $groupB, $entries[3]);
        $context->generateTeamRoundRobin($groupA)->assertCreated();
        $this->winTeamTie($context, TeamTie::query()->where('group_id', $groupA->id)->sole(), $entries, $a1->id);
        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 2)
            ->assertCreated()
            ->assertJsonPath('data.bracket_size', 4)
            ->assertJsonPath('data.byes_count', 2);

        $bracket = $this->bracket($competition);
        $roundOne = $this->teamTiesForRound($bracket, 1);

        $this->assertSame([1 => [$a1->id, null], 2 => [$a2->id, null]], $roundOne->mapWithKeys(
            fn (TeamTie $teamTie): array => [(int) $teamTie->bracket_match => [(int) $teamTie->entry1_id, $teamTie->entry2_id]],
        )->all());

        foreach ($roundOne as $teamTie) {
            $this->assertTrue((bool) $teamTie->is_bye);
            $this->assertSame(TeamTieStatus::Finished, $teamTie->status);
            $this->assertSame((int) $teamTie->entry1_id, (int) $teamTie->winner_entry_id);
            $this->assertSame(0, $teamTie->teamTieGames()->count());
        }

        $this->assertSame(0, Game::query()->whereNotNull('bracket_id')->count());
        $this->assertOrigins($competition, [$a1->id => ['Grupo A', 1], $a2->id => ['Grupo A', 2]]);
        $this->assertSame(2, data_get($this->bracketCreatedActivity()->properties, 'summary.qualified_players'));
        $this->assertSame(2, data_get($this->bracketCreatedActivity()->properties, 'summary.byes_count'));
        $this->assertSame(2, data_get($this->bracketCreatedActivity()->properties, 'summary.team_ties_created'));

        $context->generateBracketNextRound($bracket)->assertCreated();

        $final = $this->teamTiesForRound($bracket, 2)->sole();
        $this->assertSame('Final', $final->round);
        $this->assertSame([$a1->id, $a2->id], [(int) $final->entry1_id, (int) $final->entry2_id]);
        $this->assertFalse((bool) $final->is_bye);
        $this->assertSame(TeamTieStatus::Pending, $final->status);
    }

    /**
     * Crea grupos "Grupo <letra>" con $size inscripciones. Las últimas
     * $inactive[letra] inscripciones de cada grupo quedan descalificadas antes
     * del round robin; las activas lo juegan en orden de inscripción (la
     * primera gana todo) y, después, las últimas $inactiveAfterGames[letra]
     * quedan descalificadas. Devuelve las inscripciones en orden de inscripción.
     *
     * @param  list<string>  $letters
     * @param  array<string, int>  $inactive
     * @param  array<string, int>  $inactiveAfterGames
     * @return array<string, list<CompetitionEntry>>
     */
    private function createGroupPhase(
        TournamentTestContext $context,
        Competition $competition,
        array $letters,
        int $size,
        array $inactive = [],
        bool $doubles = false,
        array $inactiveAfterGames = [],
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
                $this->finishInRankOrder($context, $group, $active);
            }

            $lateInactiveCount = $inactiveAfterGames[$letter] ?? 0;

            foreach (array_slice($active, count($active) - $lateInactiveCount) as $entry) {
                $this->markInactive($context, $group, $entry);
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

    /**
     * @param  list<CompetitionEntry>  $entries
     */
    private function winTeamTie(TournamentTestContext $context, TeamTie $teamTie, array $entries, int $winnerEntryId): void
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

    private function bracket(Competition $competition): Bracket
    {
        return Bracket::query()->where('competition_id', $competition->id)->sole();
    }

    /**
     * @return Collection<int, Game>
     */
    private function bracketGames(Competition $competition)
    {
        return Game::query()
            ->where('bracket_id', $this->bracket($competition)->id)
            ->where('bracket_round', 1)
            ->orderBy('bracket_match')
            ->get();
    }

    /**
     * @return Collection<int, Game>
     */
    private function byeGames(Competition $competition)
    {
        return $this->bracketGames($competition)->filter(fn (Game $game): bool => (bool) $game->is_bye)->values();
    }

    /**
     * @return Collection<int, TeamTie>
     */
    private function teamTiesForRound(Bracket $bracket, int $round)
    {
        return TeamTie::query()
            ->where('bracket_id', $bracket->id)
            ->mainBracket()
            ->where('bracket_round', $round)
            ->orderBy('bracket_match')
            ->get();
    }

    /**
     * @return array<int, array{int, int|null}>
     */
    private function firstRoundPairs(Competition $competition): array
    {
        return $this->bracketGames($competition)
            ->mapWithKeys(fn (Game $game): array => [
                (int) $game->bracket_match => [
                    (int) $game->entry1_id,
                    $game->entry2_id === null ? null : (int) $game->entry2_id,
                ],
            ])
            ->all();
    }

    private function assertBracketShape(Competition $competition, int $bracketSize, int $byes, int $realGames): void
    {
        $bracket = $this->bracket($competition);
        $games = $this->bracketGames($competition);

        $this->assertSame($bracketSize, (int) $bracket->bracket_size);
        $this->assertSame($byes, (int) $bracket->byes_count);
        $this->assertSame(2, (int) $bracket->qualifiers_per_group);
        $this->assertCount($bracketSize / 2, $games);
        $this->assertSame(range(1, $bracketSize / 2), $games->pluck('bracket_match')->map(fn ($n): int => (int) $n)->all());
        $this->assertSame($byes, $games->where('is_bye', true)->count());
        $this->assertSame($realGames, $games->where('is_bye', false)->count());
    }

    private function assertByeGamesAreClean(Competition $competition): void
    {
        foreach ($this->byeGames($competition) as $bye) {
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
     * @param  array<int, array{string, int}>  $expected  entryId => [grupo, posición]
     */
    private function assertOrigins(Competition $competition, array $expected): void
    {
        $origins = BracketEntryOrigin::query()
            ->where('bracket_id', $this->bracket($competition)->id)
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
     * @return array{string, int}
     */
    private function originFor(Competition $competition, int $entryId): array
    {
        $origin = BracketEntryOrigin::query()
            ->where('bracket_id', $this->bracket($competition)->id)
            ->where('competition_entry_id', $entryId)
            ->sole();

        return [(string) $origin->group_name, (int) $origin->group_position];
    }

    private function bracketCreatedActivity(): Activity
    {
        return Activity::query()->where('description', AuditAction::BRACKET_CREATED->value)->sole();
    }

    private function assertBracketAudit(
        Competition $competition,
        int $qualifiedPlayers,
        int $bracketSize,
        int $byesCount,
        int $gamesCreated,
    ): void {
        $bracket = $this->bracket($competition);
        $properties = $this->bracketCreatedActivity()->properties;

        $this->assertSame($bracket->id, data_get($properties, 'new.bracket_id'));
        $this->assertSame($bracketSize, data_get($properties, 'new.bracket_size'));
        $this->assertSame($qualifiedPlayers, data_get($properties, 'summary.qualified_players'));
        $this->assertSame($bracketSize, data_get($properties, 'summary.bracket_size'));
        $this->assertSame($byesCount, data_get($properties, 'summary.byes_count'));
        $this->assertSame($gamesCreated, data_get($properties, 'summary.games_created'));
        $this->assertSame($qualifiedPlayers, BracketEntryOrigin::query()->where('bracket_id', $bracket->id)->count());
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function groupGamesSnapshot(Competition $competition): array
    {
        return Game::query()
            ->where('competition_id', $competition->id)
            ->whereNotNull('group_id')
            ->orderBy('id')
            ->get(['id', 'entry1_id', 'entry2_id', 'winner_entry_id', 'status', 'updated_at'])
            ->map(fn (Game $game): array => $game->getAttributes())
            ->all();
    }
}
