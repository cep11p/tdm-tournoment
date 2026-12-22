<?php

namespace Tests\Feature\Competition;

use App\Enums\AuditAction;
use App\Enums\CompetitionFinalStandingSource;
use App\Enums\GameStatus;
use App\Enums\GroupPlayerStatus;
use App\Enums\TeamTieModality;
use App\Enums\TeamTieStatus;
use App\Enums\TournamentStatus;
use App\Models\Bracket;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\CompetitionEntryMember;
use App\Models\CompetitionFinalStanding;
use App\Models\Game;
use App\Models\Group;
use App\Models\GroupEntry;
use App\Models\Ranking;
use App\Models\RankingTransaction;
use App\Models\TeamTie;
use App\Support\Competition\CompetitionStatusResolver;
use App\Support\Competition\GroupEliminatedEntriesFinalPositionResolver;
use App\Support\Group\GroupStandingsResolver;
use Database\Seeders\RankingSeeder;
use Illuminate\Validation\ValidationException;
use Spatie\Activitylog\Models\Activity;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

/**
 * BUG-01: un grupo reducido por bajas a cero o un activo, sin partidos, no
 * bloquea la consolidación de la clasificación final. Las posiciones siguen el
 * algoritmo vigente y las demás tablas provisorias siguen rechazándose.
 */
class CompetitionFinalStandingsWithdrawnGroupsTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    private const INCOMPLETE_MESSAGE = 'No se puede consolidar la clasificación final porque la competencia no está finalizada.';

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    // A. Singles, un clasificado por grupo.
    public function test_singles_one_qualifier_with_group_emptied_before_fixture_consolidates_final_standings(): void
    {
        $this->seed(RankingSeeder::class);
        $context = $this->tournamentContext();
        $competition = $context->createCompetition(setsToWin: 2);
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, inactive: ['D' => 3]);
        $context->createBracket($competition, qualifiedPerGroup: 1)
            ->assertCreated()
            ->assertJsonPath('data.bracket_size', 4)
            ->assertJsonPath('data.byes_count', 1);

        $final = $this->playBracketViaApi($context, $competition);

        $this->assertFinalPersisted($final);
        $this->assertSame('completed', CompetitionStatusResolver::resolve($competition->fresh())['code']);

        $bracket = $this->bracket($competition);
        $semifinal = $context->bracketGamesForRound($bracket, 1)->sole(fn (Game $game): bool => ! $game->is_bye);
        $semifinalLoser = (int) $semifinal->entry2_id;
        $groupD = $this->groupStandingOrder($competition, 'Grupo D');

        $this->assertFinalStandings($competition, [
            (int) $final->entry1_id => [1, 1, CompetitionFinalStandingSource::Final],
            (int) $final->entry2_id => [2, 2, CompetitionFinalStandingSource::Final],
            $semifinalLoser => [3, 4, CompetitionFinalStandingSource::Semifinal],
            $groups['A'][1]->id => [4, 7, CompetitionFinalStandingSource::GroupStage],
            $groups['B'][1]->id => [4, 7, CompetitionFinalStandingSource::GroupStage],
            $groups['C'][1]->id => [4, 7, CompetitionFinalStandingSource::GroupStage],
            $groupD[0] => [4, 7, CompetitionFinalStandingSource::GroupStage],
            $groups['A'][2]->id => [8, 11, CompetitionFinalStandingSource::GroupStage],
            $groups['B'][2]->id => [8, 11, CompetitionFinalStandingSource::GroupStage],
            $groups['C'][2]->id => [8, 11, CompetitionFinalStandingSource::GroupStage],
            $groupD[1] => [8, 11, CompetitionFinalStandingSource::GroupStage],
            $groupD[2] => [12, 12, CompetitionFinalStandingSource::GroupStage],
        ]);

        $this->assertRankingPoints($competition, RankingSeeder::SINGLES_NAME, [
            (int) $final->entry1_id => 100,
            (int) $final->entry2_id => 70,
            $semifinalLoser => 45,
        ], defaultPoints: 2, expectedRows: 12);
    }

    // B. Dos clasificados por grupo: semifinales por BYE y final del mismo grupo.
    public function test_two_qualifiers_with_group_emptied_before_fixture_completes_same_group_final(): void
    {
        $this->seed(RankingSeeder::class);
        $context = $this->tournamentContext();
        $competition = $context->createCompetition(setsToWin: 2);
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B'], 3, inactive: ['B' => 3]);
        [$a1, $a2, $a3] = $groups['A'];
        $context->createBracket($competition, qualifiedPerGroup: 2)
            ->assertCreated()
            ->assertJsonPath('data.byes_count', 2);

        $bracket = $this->bracket($competition);
        $roundOne = $context->bracketGamesForRound($bracket, 1);
        $this->assertCount(2, $roundOne);
        $this->assertTrue($roundOne->every(fn (Game $game): bool => (bool) $game->is_bye));

        $final = $this->playBracketViaApi($context, $competition);

        $this->assertSame([$a1->id, $a2->id], [(int) $final->entry1_id, (int) $final->entry2_id]);
        $this->assertFinalPersisted($final);
        $this->assertSame($a1->id, (int) $final->winner_entry_id);
        $this->assertSame('completed', CompetitionStatusResolver::resolve($competition->fresh())['code']);

        $this->assertTwoQualifierStandings($competition, $a1->id, $a2->id, $a3->id);

        $this->assertRankingPoints($competition, RankingSeeder::SINGLES_NAME, [
            $a1->id => 100,
            $a2->id => 70,
        ], defaultPoints: 2, expectedRows: 6);

        $this->getJson($context->apiUrl("competitions/{$competition->id}/final-standings"))
            ->assertOk()
            ->assertJsonCount(6, 'data');
    }

    // C. Dobles.
    public function test_doubles_with_group_emptied_before_fixture_consolidates_final_standings(): void
    {
        $this->seed(RankingSeeder::class);
        $context = $this->tournamentContext();
        $competition = $context->createDoublesCompetition(setsToWin: 2);
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B'], 3, inactive: ['B' => 3], doubles: true);
        [$a1, $a2, $a3] = $groups['A'];
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();

        $final = $this->playBracketViaApi($context, $competition);

        $this->assertFinalPersisted($final);
        $this->assertSame($a1->id, (int) $final->winner_entry_id);
        $this->assertSame('completed', CompetitionStatusResolver::resolve($competition->fresh())['code']);
        $this->assertTwoQualifierStandings($competition, $a1->id, $a2->id, $a3->id);

        // Dos integrantes por pareja: una transacción por jugador.
        $this->assertRankingPoints($competition, RankingSeeder::DOUBLES_NAME, [
            $a1->id => 100,
            $a2->id => 70,
        ], defaultPoints: 2, expectedRows: 12);
    }

    // D. Equipos: el partido individual que define la final no se rechaza.
    public function test_team_competition_with_group_emptied_before_team_ties_completes_final(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createTeamCompetition(4);
        $entries = $context->registerTeams($competition, 4, 4);
        [$a1, $a2, $b1, $b2] = $entries;
        $groupA = $context->createGroupWithEntries($competition, [$a1, $a2], 'Grupo A');
        $groupB = $context->createGroupWithEntries($competition, [$b1, $b2], 'Grupo B');
        $this->markInactive($context, $groupB, $b1);
        $this->markInactive($context, $groupB, $b2, 'withdrawn');
        $context->generateTeamRoundRobin($groupA)->assertCreated();
        $this->winTeamTie($context, TeamTie::query()->where('group_id', $groupA->id)->sole(), $a1->id);
        $this->assertSame(0, $groupB->teamTies()->count());

        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $bracket = $this->bracket($competition);
        $context->generateBracketNextRound($bracket)->assertCreated();
        $final = TeamTie::query()->where('bracket_id', $bracket->id)->mainBracket()->where('round', 'Final')->sole();

        $this->winTeamTie($context, $final, $a2->id);

        $final->refresh();
        $this->assertSame(TeamTieStatus::Finished, $final->status);
        $this->assertSame($a2->id, (int) $final->winner_entry_id);
        $this->assertSame('completed', CompetitionStatusResolver::resolve($competition->fresh())['code']);

        $groupBOrder = $this->groupStandingOrder($competition, 'Grupo B');
        $this->assertFinalStandings($competition, [
            $a2->id => [1, 1, CompetitionFinalStandingSource::Final],
            $a1->id => [2, 2, CompetitionFinalStandingSource::Final],
            $groupBOrder[0] => [3, 3, CompetitionFinalStandingSource::GroupStage],
            $groupBOrder[1] => [4, 4, CompetitionFinalStandingSource::GroupStage],
        ]);

        // Equipos no otorga ranking (regla vigente).
        $this->assertSame(0, RankingTransaction::query()->where('competition_id', $competition->id)->count());
    }

    // E. Retirados: grupo reducido a cero activos.
    public function test_group_emptied_by_withdrawals_before_fixture_consolidates_and_keeps_statuses(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition(setsToWin: 2);
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B'], 3, inactive: ['B' => 3], status: 'withdrawn');
        [$a1, $a2, $a3] = $groups['A'];
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();

        $final = $this->playBracketViaApi($context, $competition);

        $this->assertFinalPersisted($final);
        $this->assertTwoQualifierStandings($competition, $a1->id, $a2->id, $a3->id);

        foreach ($groups['B'] as $entry) {
            $this->assertSame(GroupPlayerStatus::Withdrawn, $this->groupEntryStatus($entry));
        }
    }

    // E. Retirado y descalificado: grupo reducido a un activo, que clasifica sin jugar.
    public function test_group_reduced_to_one_active_by_mixed_withdrawals_consolidates_final_standings(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition(setsToWin: 2);
        $groups = $this->createGroupPhase($context, $competition, ['A'], 3);

        // Grupo B: un retirado y un descalificado antes del fixture.
        $players = $context->createPlayers(3);
        $b1 = $context->registerPlayer($competition, $players[0]);
        $b2 = $context->registerPlayer($competition, $players[1]);
        $b3 = $context->registerPlayer($competition, $players[2]);
        $groupB = $context->createGroupWithEntries($competition, [$b1, $b2, $b3], 'Grupo B');
        $this->markInactive($context, $groupB, $b2, 'withdrawn');
        $this->markInactive($context, $groupB, $b3, 'disqualified');
        $this->assertSame(0, $groupB->games()->count());

        [$a1, $a2, $a3] = $groups['A'];
        $context->createBracket($competition, qualifiedPerGroup: 1)
            ->assertCreated()
            ->assertJsonPath('data.bracket_size', 2);

        $final = $this->playBracketViaApi($context, $competition);

        $this->assertSame([$a1->id, $b1->id], [(int) $final->entry1_id, (int) $final->entry2_id]);
        $this->assertFinalPersisted($final);
        $this->assertSame('completed', CompetitionStatusResolver::resolve($competition->fresh())['code']);

        $groupBOrder = $this->groupStandingOrder($competition, 'Grupo B');
        $this->assertSame($b1->id, $groupBOrder[0]);

        $this->assertFinalStandings($competition, [
            $a1->id => [1, 1, CompetitionFinalStandingSource::Final],
            $b1->id => [2, 2, CompetitionFinalStandingSource::Final],
            $a2->id => [3, 4, CompetitionFinalStandingSource::GroupStage],
            $groupBOrder[1] => [3, 4, CompetitionFinalStandingSource::GroupStage],
            $a3->id => [5, 6, CompetitionFinalStandingSource::GroupStage],
            $groupBOrder[2] => [5, 6, CompetitionFinalStandingSource::GroupStage],
        ]);

        $this->assertSame(GroupPlayerStatus::Withdrawn, $this->groupEntryStatus($b2));
        $this->assertSame(GroupPlayerStatus::Disqualified, $this->groupEntryStatus($b3));
    }

    // F. Control: vaciado después de jugar (no depende de la excepción).
    public function test_group_emptied_after_playing_its_games_still_consolidates(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition(setsToWin: 2);
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B'], 3, inactiveAfterGames: ['B' => 3]);
        [$a1, $a2, $a3] = $groups['A'];
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();

        $final = $this->playBracketViaApi($context, $competition);

        $this->assertFinalPersisted($final);
        $this->assertSame(3, Group::query()->where('competition_id', $competition->id)->where('name', 'Grupo B')->sole()->games()->count());
        $this->assertTwoQualifierStandings($competition, $a1->id, $a2->id, $a3->id);
    }

    // F. Control: grupo con varios activos y sin fixture.
    public function test_group_with_several_active_entries_and_no_fixture_still_blocks_consolidation(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A'], 3);
        $this->createGroupPhase($context, $competition, ['B'], 3, skipFixture: true);

        $this->assertResolverRejects($competition);
    }

    // F. Control: grupo con partidos pendientes (incluido un descalificado).
    public function test_group_with_pending_games_still_blocks_consolidation(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A'], 3);
        $groups = $this->createGroupPhase($context, $competition, ['B'], 4, skipFixture: true);
        $groupB = $this->group($competition, 'Grupo B');
        $context->generateRoundRobin($groupB)->assertCreated();
        $this->markInactive($context, $groupB, $groups['B'][3]);

        $this->assertTrue($groupB->games()->where('status', GameStatus::Pending)->exists());
        $this->assertResolverRejects($competition);
    }

    // F. Control: la excepción exige que el grupo no tenga partidos.
    public function test_group_reduced_by_withdrawals_with_an_unfinished_game_still_blocks_consolidation(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A'], 3);
        $this->createGroupPhase($context, $competition, ['B'], 3, inactiveAfterGames: ['B' => 3]);
        $groupB = $this->group($competition, 'Grupo B');

        // Estado forzado: grupo sin activos con un partido sin resolver.
        $groupB->games()->firstOrFail()->update(['status' => GameStatus::Pending, 'winner_entry_id' => null]);

        $this->assertResolverRejects($competition);
    }

    // F. Control: grupo originalmente vacío o con un solo integrante.
    public function test_groups_with_fewer_than_two_members_still_block_consolidation(): void
    {
        $context = $this->tournamentContext();

        $emptyGroupCompetition = $context->createCompetition();
        $this->createGroupPhase($context, $emptyGroupCompetition, ['A'], 3);
        $context->createGroup($emptyGroupCompetition, 'Grupo B');
        $this->assertResolverRejects($emptyGroupCompetition);

        $singleMemberCompetition = $context->createCompetition();
        $this->createGroupPhase($context, $singleMemberCompetition, ['A'], 3);
        $this->createGroupPhase($context, $singleMemberCompetition, ['B'], 1);
        $this->assertResolverRejects($singleMemberCompetition);

        $singleWithdrawnCompetition = $context->createCompetition();
        $this->createGroupPhase($context, $singleWithdrawnCompetition, ['A'], 3);
        $this->createGroupPhase($context, $singleWithdrawnCompetition, ['B'], 1, inactive: ['B' => 1]);
        $this->assertResolverRejects($singleWithdrawnCompetition);
    }

    // G. Cierre del torneo.
    public function test_tournament_with_group_emptied_by_withdrawals_closes_normally(): void
    {
        $this->seed(RankingSeeder::class);
        $context = $this->tournamentContext();
        $competition = $context->createCompetition(setsToWin: 2);
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B'], 3, inactive: ['B' => 3]);
        [$a1, $a2, $a3] = $groups['A'];
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $this->playBracketViaApi($context, $competition);

        $standingsBefore = $this->finalStandingRows($competition);
        $transactionsBefore = RankingTransaction::query()->where('competition_id', $competition->id)->count();
        $this->assertCount(6, $standingsBefore);
        $this->assertSame(6, $transactionsBefore);

        $context->closeTournament($competition->tournament)
            ->assertOk()
            ->assertJsonPath('data.results_summary.completed_competitions', 1);

        $this->assertSame(TournamentStatus::Finished, $competition->tournament->fresh()->status);
        $this->assertSame($standingsBefore, $this->finalStandingRows($competition));
        $this->assertTwoQualifierStandings($competition, $a1->id, $a2->id, $a3->id);
        $this->assertSame($transactionsBefore, RankingTransaction::query()->where('competition_id', $competition->id)->count());
        $this->assertSame(1, Activity::query()->where('description', AuditAction::TOURNAMENT_CLOSED->value)->count());
    }

    // G. El cierre sigue exigiendo competencias finalizadas.
    public function test_tournament_with_group_emptied_by_withdrawals_cannot_close_before_the_final(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition(setsToWin: 2);
        $this->createGroupPhase($context, $competition, ['A', 'B'], 3, inactive: ['B' => 3]);
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();
        $context->generateBracketNextRound($this->bracket($competition))->assertCreated();

        $context->closeTournament($competition->tournament)->assertUnprocessable();

        $this->assertNotSame(TournamentStatus::Finished, $competition->tournament->fresh()->status);
        $this->assertSame(0, CompetitionFinalStanding::query()->where('competition_id', $competition->id)->count());
    }

    // ------------------------------------------------------------------ helpers

    /**
     * Juega cada ronda por API (gana el lado 1) hasta la final.
     */
    private function playBracketViaApi(TournamentTestContext $context, Competition $competition): Game
    {
        $bracket = $this->bracket($competition);

        while (true) {
            $round = (int) Game::query()->where('bracket_id', $bracket->id)->mainBracket()->max('bracket_round');
            $games = $context->bracketGamesForRound($bracket, $round);

            foreach ($games as $game) {
                if ($game->is_bye || $game->status === GameStatus::Finished) {
                    continue;
                }

                $context->finishGameByEntryViaApi($game, (int) $game->entry1_id)->assertOk();
            }

            $final = $games->first(fn (Game $game): bool => $game->round === 'Final');

            if ($final !== null) {
                return $final->fresh();
            }

            $context->generateBracketNextRound($bracket)->assertCreated();
        }
    }

    private function assertFinalPersisted(Game $final): void
    {
        $final->refresh();

        $this->assertSame(GameStatus::Finished, $final->status);
        $this->assertSame((int) $final->entry1_id, (int) $final->winner_entry_id);
        $this->assertSame((int) $final->sets_to_win, $final->sets()->count());

        $decidingSet = Activity::query()
            ->where('description', AuditAction::GAME_SET_RECORDED->value)
            ->where('subject_type', $final->getMorphClass())
            ->where('subject_id', $final->id)
            ->latest('id')
            ->firstOrFail();

        $this->assertSame((int) $final->winner_entry_id, data_get($decidingSet->properties, 'summary.winner_entry_id'));
    }

    private function assertTwoQualifierStandings(Competition $competition, int $a1, int $a2, int $a3): void
    {
        $groupB = $this->groupStandingOrder($competition, 'Grupo B');

        $this->assertFinalStandings($competition, [
            $a1 => [1, 1, CompetitionFinalStandingSource::Final],
            $a2 => [2, 2, CompetitionFinalStandingSource::Final],
            $a3 => [3, 4, CompetitionFinalStandingSource::GroupStage],
            $groupB[0] => [3, 4, CompetitionFinalStandingSource::GroupStage],
            $groupB[1] => [5, 5, CompetitionFinalStandingSource::GroupStage],
            $groupB[2] => [6, 6, CompetitionFinalStandingSource::GroupStage],
        ]);
    }

    /**
     * @param  array<int, array{0: int, 1: int, 2: CompetitionFinalStandingSource}>  $expected
     */
    private function assertFinalStandings(Competition $competition, array $expected): void
    {
        ksort($expected);
        $actual = [];

        foreach ($this->finalStandingRows($competition) as $entryId => $row) {
            $actual[$entryId] = [$row[0], $row[1], CompetitionFinalStandingSource::from($row[2])];
        }

        $this->assertSame($expected, $actual);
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
    private function assertRankingPoints(
        Competition $competition,
        string $rankingName,
        array $pointsByEntry,
        int $defaultPoints,
        int $expectedRows,
    ): void {
        $ranking = Ranking::query()->where('name', $rankingName)->firstOrFail();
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

    private function assertResolverRejects(Competition $competition): void
    {
        try {
            app(GroupEliminatedEntriesFinalPositionResolver::class)->resolve($competition->fresh(), []);
            $this->fail('La clasificación final debía rechazarse.');
        } catch (ValidationException $exception) {
            $this->assertSame(self::INCOMPLETE_MESSAGE, $exception->errors()['competition'][0] ?? null);
        }
    }

    /**
     * @return list<int>
     */
    private function groupStandingOrder(Competition $competition, string $groupName): array
    {
        return app(GroupStandingsResolver::class)
            ->calculate($this->group($competition, $groupName))
            ->standings
            ->map(fn ($standing): int => (int) $standing->competitionEntryId)
            ->values()
            ->all();
    }

    private function group(Competition $competition, string $name): Group
    {
        return Group::query()->where('competition_id', $competition->id)->where('name', $name)->sole();
    }

    private function bracket(Competition $competition): Bracket
    {
        return Bracket::query()->where('competition_id', $competition->id)->sole();
    }

    private function groupEntryStatus(CompetitionEntry $entry): GroupPlayerStatus
    {
        return GroupEntry::query()->where('competition_entry_id', $entry->id)->sole()->status;
    }

    /**
     * Crea grupos "Grupo <letra>" con $size inscripciones. Las últimas
     * $inactive[letra] quedan con baja antes del round robin; las activas lo
     * juegan en orden de inscripción (la primera gana todo) y, después, las
     * últimas $inactiveAfterGames[letra] quedan con baja.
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
        string $status = 'disqualified',
        bool $skipFixture = false,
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

            foreach (array_slice($entries, $size - ($inactive[$letter] ?? 0)) as $entry) {
                $this->markInactive($context, $group, $entry, $status);
            }

            $active = array_slice($entries, 0, $size - ($inactive[$letter] ?? 0));

            if (! $skipFixture && count($active) >= 2) {
                $context->generateRoundRobin($group)->assertCreated();
                $this->finishInRankOrder($context, $group, $active);
            }

            $lateInactiveCount = $inactiveAfterGames[$letter] ?? 0;

            foreach (array_slice($active, count($active) - $lateInactiveCount) as $entry) {
                $this->markInactive($context, $group, $entry, $status);
            }

            $entriesByGroup[$letter] = $entries;
        }

        return $entriesByGroup;
    }

    private function markInactive(
        TournamentTestContext $context,
        Group $group,
        CompetitionEntry $entry,
        string $status = 'disqualified',
    ): void {
        $this->postJson($context->apiUrl("groups/{$group->id}/player-status"), [
            'competition_entry_id' => $entry->id,
            'status' => $status,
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
     * Gana el enfrentamiento por API, partido por partido, hasta que queda definido.
     */
    private function winTeamTie(TournamentTestContext $context, TeamTie $teamTie, int $winnerEntryId): void
    {
        foreach ($teamTie->teamTieGames()->orderBy('slot_order')->pluck('slot_order') as $slotOrder) {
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
