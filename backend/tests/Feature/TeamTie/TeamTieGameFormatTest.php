<?php

namespace Tests\Feature\TeamTie;

use App\Enums\BracketGamePurpose;
use App\Enums\CompetitionFormat;
use App\Enums\GameStatus;
use App\Enums\TeamTieModality;
use App\Enums\ThirdPlaceMode;
use App\Models\Bracket;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\CompetitionEntryMember;
use App\Models\Game;
use App\Models\Group;
use App\Models\TeamTie;
use App\Models\TeamTieFormat;
use App\Models\TeamTieFormatSlot;
use App\Models\TeamTieGame;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

class TeamTieGameFormatTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    private const GROUP_BEST_OF = 3;

    private const KNOCKOUT_BEST_OF = 5;

    private const SEMIFINAL_BEST_OF = 7;

    private const FINAL_BEST_OF = 1;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    public function test_group_round_robin_uses_group_stage_best_of(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->createFormattedTeamCompetition($context);
        $entries = $context->registerTeams($competition, 2, 4);
        $group = $context->createGroupWithEntries($competition, $entries);

        $context->generateTeamRoundRobin($group)->assertCreated();

        $teamTie = TeamTie::query()->where('group_id', $group->id)->sole();
        $this->assertTeamTieFormat($teamTie, self::GROUP_BEST_OF, 2);
        $this->assertSame(3, (int) $teamTie->victories_required);
        $this->assertSame(5, $teamTie->teamTieGames()->count());
    }

    public function test_late_assignment_uses_group_stage_best_of(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->createFormattedTeamCompetition($context, teamSize: 2);
        $entries = $context->registerTeams($competition, 4, 2);
        $group = $context->createGroupWithEntries($competition, array_slice($entries, 0, 3));

        $context->generateTeamRoundRobin($group)->assertCreated();
        $existingIds = TeamTie::query()->where('group_id', $group->id)->pluck('id')->all();

        $context->assignEntryToGroupViaApi($group, $entries[3])->assertCreated();

        $newTeamTies = TeamTie::query()
            ->where('group_id', $group->id)
            ->whereNotIn('id', $existingIds)
            ->get();

        $this->assertSame(3, $newTeamTies->count());

        foreach ($newTeamTies as $teamTie) {
            $this->assertTeamTieFormat($teamTie, self::GROUP_BEST_OF, 2);
        }

        foreach (TeamTie::query()->whereIn('id', $existingIds)->get() as $teamTie) {
            $this->assertTeamTieFormat($teamTie, self::GROUP_BEST_OF, 2);
        }
    }

    public function test_direct_knockout_two_teams_uses_final_best_of(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->createFormattedTeamCompetition($context, CompetitionFormat::KnockoutDirect);
        $context->registerTeams($competition, 2, 4);
        $context->createBracket($competition)->assertCreated();

        $final = TeamTie::query()->where('competition_id', $competition->id)->sole();

        $this->assertSame('Final', $final->round);
        $this->assertTeamTieFormat($final, self::FINAL_BEST_OF, 1);
        $this->assertNull(Game::query()->whereHas('teamTieGame')->whereNotNull('bracket_id')->first());
    }

    public function test_direct_knockout_four_teams_uses_semifinal_best_of(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->createFormattedTeamCompetition($context, CompetitionFormat::KnockoutDirect);
        $context->registerTeams($competition, 4, 4);
        $context->createBracket($competition)->assertCreated();

        $semifinals = TeamTie::query()
            ->where('competition_id', $competition->id)
            ->mainBracket()
            ->where('bracket_round', 1)
            ->get();

        $this->assertCount(2, $semifinals);

        foreach ($semifinals as $teamTie) {
            $this->assertSame('Semifinal', $teamTie->round);
            $this->assertTeamTieFormat($teamTie, self::SEMIFINAL_BEST_OF, 4);
        }
    }

    public function test_direct_knockout_eight_teams_uses_knockout_stage_best_of(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->createFormattedTeamCompetition($context, CompetitionFormat::KnockoutDirect);
        $context->registerTeams($competition, 8, 4);
        $context->createBracket($competition)->assertCreated();

        $quarterfinals = TeamTie::query()
            ->where('competition_id', $competition->id)
            ->mainBracket()
            ->where('bracket_round', 1)
            ->where('is_bye', false)
            ->get();

        $this->assertCount(4, $quarterfinals);

        foreach ($quarterfinals as $teamTie) {
            $this->assertSame('Cuartos de final', $teamTie->round);
            $this->assertTeamTieFormat($teamTie, self::KNOCKOUT_BEST_OF, 3);
        }
    }

    public function test_groups_knockout_first_round_uses_round_format(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->createFormattedTeamCompetition($context);
        $entries = $context->registerTeams($competition, 4, 4);
        $groupA = $context->createGroupWithEntries($competition, [$entries[0], $entries[1]], 'Grupo A');
        $groupB = $context->createGroupWithEntries($competition, [$entries[2], $entries[3]], 'Grupo B');

        $context->generateTeamRoundRobin($groupA)->assertCreated();
        $context->generateTeamRoundRobin($groupB)->assertCreated();

        $this->finishGroupTies($context, $groupA, $entries);
        $this->finishGroupTies($context, $groupB, $entries);

        $context->createBracket($competition, 1)->assertCreated();

        $final = TeamTie::query()->whereNotNull('bracket_id')->sole();

        $this->assertSame('Final', $final->round);
        $this->assertTeamTieFormat($final, self::FINAL_BEST_OF, 1);
    }

    public function test_groups_knockout_semifinals_use_semifinal_best_of(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->createFormattedTeamCompetition($context);
        $entries = $context->registerTeams($competition, 4, 4);
        $groupA = $context->createGroupWithEntries($competition, [$entries[0], $entries[1]], 'Grupo A');
        $groupB = $context->createGroupWithEntries($competition, [$entries[2], $entries[3]], 'Grupo B');

        $context->generateTeamRoundRobin($groupA)->assertCreated();
        $context->generateTeamRoundRobin($groupB)->assertCreated();

        $this->finishGroupTies($context, $groupA, $entries);
        $this->finishGroupTies($context, $groupB, $entries);

        $context->createBracket($competition, 2)->assertCreated();

        $semifinals = TeamTie::query()
            ->where('competition_id', $competition->id)
            ->whereNotNull('bracket_id')
            ->mainBracket()
            ->get();

        $this->assertCount(2, $semifinals);

        foreach ($semifinals as $teamTie) {
            $this->assertSame('Semifinal', $teamTie->round);
            $this->assertTeamTieFormat($teamTie, self::SEMIFINAL_BEST_OF, 4);
        }
    }

    public function test_play_in_uses_knockout_stage_best_of(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->createFormattedTeamCompetition($context, teamSize: 2);
        $competition->update(['qualified_per_group' => 3]);
        $entries = $context->registerTeams($competition, 12, 2);

        foreach (['A', 'B', 'C', 'D'] as $index => $letter) {
            $groupEntries = array_slice($entries, $index * 3, 3);
            $group = $context->createGroupWithEntries($competition, $groupEntries, 'Grupo '.$letter);
            $context->generateTeamRoundRobin($group)->assertCreated();
            $this->finishGroupByRank($context, $group, $groupEntries, $entries);
        }

        $context->createBracket($competition)->assertCreated();

        $firstRound = TeamTie::query()
            ->where('competition_id', $competition->id)
            ->whereNotNull('bracket_id')
            ->mainBracket()
            ->where('bracket_round', 1)
            ->where('is_bye', false)
            ->get();

        $this->assertNotEmpty($firstRound);

        foreach ($firstRound as $teamTie) {
            $this->assertSame('8vos de final', $teamTie->round);
            $this->assertTeamTieFormat($teamTie, self::KNOCKOUT_BEST_OF, 3);
        }
    }

    public function test_next_round_final_uses_final_best_of(): void
    {
        $setup = $this->createDirectFourTeamBracket();
        $context = $setup['context'];
        $entries = $setup['entries'];
        $bracket = $setup['bracket'];

        $semifinals = TeamTie::query()
            ->where('bracket_id', $bracket->id)
            ->mainBracket()
            ->where('bracket_round', 1)
            ->orderBy('bracket_match')
            ->get();

        $this->winTeamTie($context, $semifinals[0], $entries, (int) $entries[0]->id);
        $this->winTeamTie($context, $semifinals[1], $entries, (int) $entries[2]->id);

        $context->generateBracketNextRound($bracket)->assertCreated();

        $final = TeamTie::query()
            ->where('bracket_id', $bracket->id)
            ->where('round', 'Final')
            ->sole();

        $this->assertTeamTieFormat($final, self::FINAL_BEST_OF, 1);
    }

    public function test_third_place_playoff_uses_semifinal_best_of(): void
    {
        $setup = $this->createDirectFourTeamBracket(ThirdPlaceMode::Playoff);
        $context = $setup['context'];
        $entries = $setup['entries'];
        $bracket = $setup['bracket'];

        $semifinals = TeamTie::query()
            ->where('bracket_id', $bracket->id)
            ->mainBracket()
            ->where('bracket_round', 1)
            ->orderBy('bracket_match')
            ->get();

        $this->winTeamTie($context, $semifinals[0], $entries, (int) $entries[0]->id);
        $this->winTeamTie($context, $semifinals[1], $entries, (int) $entries[2]->id);

        $context->generateBracketNextRound($bracket)->assertCreated();

        $thirdPlace = TeamTie::query()
            ->where('bracket_id', $bracket->id)
            ->thirdPlace()
            ->sole();

        $this->assertSame('Tercer puesto', $thirdPlace->round);
        $this->assertSame(BracketGamePurpose::ThirdPlace, $thirdPlace->bracket_purpose);
        $this->assertTeamTieFormat($thirdPlace, self::SEMIFINAL_BEST_OF, 4);
    }

    public function test_correction_rematerializes_final_with_final_best_of(): void
    {
        $setup = $this->createDirectFourTeamBracket();
        $context = $setup['context'];
        $entries = $setup['entries'];
        $bracket = $setup['bracket'];

        $semifinals = TeamTie::query()
            ->where('bracket_id', $bracket->id)
            ->mainBracket()
            ->where('bracket_round', 1)
            ->orderBy('bracket_match')
            ->get();

        $this->winTeamTieThreeTwo($context, $semifinals[0], $entries, (int) $entries[0]->id);
        $this->winTeamTie($context, $semifinals[1], $entries, (int) $entries[3]->id);

        $context->generateBracketNextRound($bracket)->assertCreated();

        $final = TeamTie::query()->where('round', 'Final')->sole();
        $this->assertSame((int) $entries[0]->id, (int) $final->entry1_id);
        $this->assertTeamTieFormat($final, self::FINAL_BEST_OF, 1);
        $previousGameIds = $final->teamTieGames()->pluck('game_id')->all();

        $slotFive = $this->rubberAt($semifinals[0]->fresh(), 5);
        $context->correctResult($slotFive->game->fresh(), 'Corrección de resultado de semifinal', $this->winningSetsFor($slotFive->game->fresh(), false))->assertOk();

        $final->refresh();
        $this->assertSame((int) $entries[3]->id, (int) $final->entry1_id);
        $this->assertSame(5, $final->teamTieGames()->count());
        $this->assertTeamTieFormat($final, self::FINAL_BEST_OF, 1);
        $this->assertEmpty(array_intersect($previousGameIds, $final->teamTieGames()->pluck('game_id')->all()));
    }

    public function test_team_tie_format_does_not_define_set_format(): void
    {
        $context = $this->tournamentContext();
        $format = TeamTieFormat::query()->create([
            'name' => 'Copa 3',
            'description' => 'Formato de tres partidos',
            'victories_required' => 2,
            'active' => true,
        ]);

        foreach ([TeamTieModality::Singles, TeamTieModality::Doubles, TeamTieModality::Singles] as $index => $modality) {
            TeamTieFormatSlot::query()->create([
                'team_tie_format_id' => $format->id,
                'slot_order' => $index + 1,
                'modality' => $modality,
            ]);
        }

        $competition = $this->createFormattedTeamCompetition($context, CompetitionFormat::KnockoutDirect);
        $competition->update(['team_tie_format_id' => $format->id]);
        $context->registerTeams($competition, 2, 4);
        $context->createBracket($competition)->assertCreated();

        $final = TeamTie::query()->where('competition_id', $competition->id)->sole();

        $this->assertSame(2, (int) $final->victories_required);
        $this->assertSame('Copa 3', $final->format_name);
        $this->assertSame(3, $final->teamTieGames()->count());
        $this->assertTeamTieFormat($final, self::FINAL_BEST_OF, 1);
    }

    public function test_internal_game_finishes_according_to_sets_to_win(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->createFormattedTeamCompetition($context, CompetitionFormat::KnockoutDirect);
        $competition->update([
            'group_stage_best_of' => 5,
            'final_best_of' => 3,
        ]);
        $entries = $context->registerTeams($competition, 2, 4);
        $context->createBracket($competition)->assertCreated();

        $final = TeamTie::query()->where('competition_id', $competition->id)->sole();
        $rubber = $this->rubberAt($final, 1);
        $this->lineupRubber($context, $rubber, $entries);
        $game = $rubber->game->fresh();

        $this->assertSame(3, (int) $game->best_of);
        $this->assertSame(2, (int) $game->sets_to_win);

        $winnerIsEntry1 = true;
        $context->recordSet($game, 1, $winnerIsEntry1 ? 11 : 5, $winnerIsEntry1 ? 5 : 11)->assertOk();

        $game->refresh();
        $this->assertSame(GameStatus::InProgress, $game->status);
        $this->assertNull($game->winner_entry_id);

        $context->recordSet($game, 2, 11, 7)->assertOk();

        $game->refresh();
        $this->assertSame(GameStatus::Finished, $game->status);
        $this->assertSame((int) $game->entry1_id, (int) $game->winner_entry_id);
    }

    public function test_materialized_snapshot_is_preserved_when_competition_format_changes(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->createFormattedTeamCompetition($context, CompetitionFormat::KnockoutDirect);
        $context->registerTeams($competition, 2, 4);
        $context->createBracket($competition)->assertCreated();

        $final = TeamTie::query()->where('competition_id', $competition->id)->sole();
        $this->assertTeamTieFormat($final, self::FINAL_BEST_OF, 1);

        $competition->update([
            'group_stage_best_of' => 7,
            'knockout_stage_best_of' => 7,
            'semifinal_best_of' => 5,
            'final_best_of' => 5,
        ]);

        $this->assertTeamTieFormat($final->fresh(), self::FINAL_BEST_OF, 1);
    }

    public function test_team_tie_api_exposes_materialized_game_format(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->createFormattedTeamCompetition($context, CompetitionFormat::KnockoutDirect);
        $context->registerTeams($competition, 2, 4);
        $context->createBracket($competition)->assertCreated();

        $final = TeamTie::query()->where('competition_id', $competition->id)->sole();

        $context->showTeamTie($final)
            ->assertOk()
            ->assertJsonPath('data.team_tie_games.0.game.best_of', self::FINAL_BEST_OF)
            ->assertJsonPath('data.team_tie_games.0.game.sets_to_win', 1)
            ->assertJsonPath('data.format.victories_required', 3);
    }

    private function createFormattedTeamCompetition(
        TournamentTestContext $context,
        CompetitionFormat $format = CompetitionFormat::GroupsKnockout,
        int $teamSize = 4,
    ): Competition {
        $competition = $context->createTeamCompetition($teamSize, format: $format);
        $competition->update([
            'group_stage_best_of' => self::GROUP_BEST_OF,
            'knockout_stage_best_of' => self::KNOCKOUT_BEST_OF,
            'semifinal_best_of' => self::SEMIFINAL_BEST_OF,
            'final_best_of' => self::FINAL_BEST_OF,
            'third_place_mode' => ThirdPlaceMode::None,
        ]);

        return $competition->fresh();
    }

    /**
     * @return array{
     *     context: TournamentTestContext,
     *     competition: Competition,
     *     entries: list<CompetitionEntry>,
     *     bracket: Bracket,
     * }
     */
    private function createDirectFourTeamBracket(ThirdPlaceMode $thirdPlaceMode = ThirdPlaceMode::None): array
    {
        $context = $this->tournamentContext();
        $competition = $this->createFormattedTeamCompetition($context, CompetitionFormat::KnockoutDirect);
        $competition->update(['third_place_mode' => $thirdPlaceMode]);
        $entries = $context->registerTeams($competition, 4, 4);
        $context->createBracket($competition)->assertCreated();
        $bracket = Bracket::query()->where('competition_id', $competition->id)->sole();

        return compact('context', 'competition', 'entries', 'bracket');
    }

    private function assertTeamTieFormat(TeamTie $teamTie, int $bestOf, int $setsToWin): void
    {
        $games = Game::query()
            ->whereIn('id', $teamTie->teamTieGames()->pluck('game_id'))
            ->orderBy('id')
            ->get();

        $this->assertNotEmpty($games);

        foreach ($games as $game) {
            $this->assertSame($bestOf, (int) $game->best_of);
            $this->assertSame($setsToWin, (int) $game->sets_to_win);
        }
    }

    /**
     * @param  list<CompetitionEntry>  $entries
     */
    private function finishGroupTies(
        TournamentTestContext $context,
        Group $group,
        array $entries,
    ): void {
        foreach (TeamTie::query()->where('group_id', $group->id)->get() as $teamTie) {
            $this->winTeamTie($context, $teamTie, $entries, (int) $teamTie->entry1_id);
        }
    }

    /**
     * @param  list<CompetitionEntry>  $groupEntries
     * @param  list<CompetitionEntry>  $entries
     */
    private function finishGroupByRank(
        TournamentTestContext $context,
        Group $group,
        array $groupEntries,
        array $entries,
    ): void {
        $rank = [];

        foreach ($groupEntries as $index => $entry) {
            $rank[(int) $entry->id] = $index;
        }

        foreach (TeamTie::query()->where('group_id', $group->id)->get() as $teamTie) {
            $winnerId = $rank[(int) $teamTie->entry1_id] < $rank[(int) $teamTie->entry2_id]
                ? (int) $teamTie->entry1_id
                : (int) $teamTie->entry2_id;

            $this->winTeamTie($context, $teamTie, $entries, $winnerId);
        }
    }

    /**
     * @param  list<CompetitionEntry>  $entries
     */
    private function winTeamTieThreeTwo(
        TournamentTestContext $context,
        TeamTie $teamTie,
        array $entries,
        int $winnerEntryId,
    ): void {
        $loserEntryId = (int) $teamTie->entry1_id === $winnerEntryId
            ? (int) $teamTie->entry2_id
            : (int) $teamTie->entry1_id;

        $this->winRubber($context, $teamTie, $entries, 1, $winnerEntryId);
        $this->winRubber($context, $teamTie, $entries, 2, $loserEntryId);
        $this->winRubber($context, $teamTie, $entries, 3, $winnerEntryId);
        $this->winRubber($context, $teamTie, $entries, 4, $loserEntryId);
        $this->winRubber($context, $teamTie, $entries, 5, $winnerEntryId);
    }

    /**
     * @param  list<CompetitionEntry>  $entries
     */
    private function winTeamTie(
        TournamentTestContext $context,
        TeamTie $teamTie,
        array $entries,
        int $winnerEntryId,
    ): void {
        foreach ([1, 2, 3] as $slot) {
            $this->winRubber($context, $teamTie->fresh(), $entries, $slot, $winnerEntryId);
        }
    }

    /**
     * @param  list<CompetitionEntry>  $entries
     */
    private function winRubber(
        TournamentTestContext $context,
        TeamTie $teamTie,
        array $entries,
        int $slotOrder,
        int $winnerEntryId,
    ): void {
        $rubber = $this->rubberAt($teamTie, $slotOrder);
        $this->lineupRubber($context, $rubber, $entries);
        $context->finishGameByEntryViaApi($rubber->game->fresh(), $winnerEntryId)->assertOk();
    }

    /**
     * @return list<array{player1_score: int, player2_score: int}>
     */
    private function winningSetsFor(Game $game, bool $entry1Wins): array
    {
        $setsToWin = (int) $game->sets_to_win;
        $sets = [];

        for ($index = 0; $index < $setsToWin; $index++) {
            $sets[] = $entry1Wins
                ? ['player1_score' => 11, 'player2_score' => 5]
                : ['player1_score' => 5, 'player2_score' => 11];
        }

        return $sets;
    }

    private function rubberAt(TeamTie $teamTie, int $slotOrder): TeamTieGame
    {
        return $teamTie->teamTieGames()->where('slot_order', $slotOrder)->firstOrFail();
    }

    /**
     * @param  list<CompetitionEntry>  $entries
     */
    private function lineupRubber(
        TournamentTestContext $context,
        TeamTieGame $rubber,
        array $entries,
    ): void {
        $teamTie = $rubber->teamTie()->firstOrFail();
        $entry1 = collect($entries)->firstWhere('id', $teamTie->entry1_id);
        $entry2 = collect($entries)->firstWhere('id', $teamTie->entry2_id);
        $requiredPerSide = $rubber->modality === TeamTieModality::Doubles ? 2 : 1;

        $context->setTeamTieGameLineup($rubber, [
            'entry1_player_ids' => $this->playerIds($entry1, $requiredPerSide),
            'entry2_player_ids' => $this->playerIds($entry2, $requiredPerSide),
        ])->assertOk();
    }

    /**
     * @return list<int>
     */
    private function playerIds(CompetitionEntry $entry, int $count): array
    {
        return CompetitionEntryMember::query()
            ->where('competition_entry_id', $entry->id)
            ->orderBy('member_order')
            ->limit($count)
            ->pluck('player_id')
            ->map(fn ($id) => (int) $id)
            ->all();
    }
}
