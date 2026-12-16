<?php

namespace Tests\Feature\TeamTie;

use App\Actions\Game\RecordGameSetAction;
use App\Enums\GameStatus;
use App\Enums\TeamTieGameSide;
use App\Enums\TeamTieModality;
use App\Enums\TeamTieStatus;
use App\Models\CompetitionEntry;
use App\Models\CompetitionEntryMember;
use App\Models\GameSet;
use App\Models\TeamTie;
use App\Models\TeamTieGame;
use App\Models\TeamTieGameMember;
use App\Support\TeamTie\TeamTieGameLineupCompleteGuard;
use Illuminate\Validation\ValidationException;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

class TeamTieGameLineupRequiredForSetsTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    public function test_singles_rubber_without_lineup_rejects_first_set(): void
    {
        [$teamTie] = $this->createScheduledTeamTie();
        $rubber = $this->rubberAt($teamTie, 1);
        $game = $rubber->game;

        $this->tournamentContext()
            ->recordSet($game, 1, 11, 5)
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['game'])
            ->assertJsonPath('errors.game.0', TeamTieGameLineupCompleteGuard::MESSAGE);

        $this->assertSame(0, GameSet::query()->where('game_id', $game->id)->count());
        $this->assertSame(GameStatus::Pending, $game->fresh()->status);
        $this->assertNull($game->fresh()->winner_entry_id);
        $this->assertSame(TeamTieStatus::Pending, $teamTie->fresh()->status);
    }

    public function test_singles_rubber_with_complete_lineup_accepts_first_set(): void
    {
        [$teamTie, $entries] = $this->createScheduledTeamTie();
        $rubber = $this->rubberAt($teamTie, 1);
        $this->lineupRubber($this->tournamentContext(), $rubber, $entries);

        $this->tournamentContext()
            ->recordSet($rubber->game, 1, 11, 5)
            ->assertOk()
            ->assertJsonPath('data.status', GameStatus::Finished->value);

        $this->assertSame(1, GameSet::query()->where('game_id', $rubber->game_id)->count());
    }

    public function test_scorekeeper_receives_domain_422_without_lineup(): void
    {
        [$teamTie] = $this->createScheduledTeamTie();
        $game = $this->rubberAt($teamTie, 1)->game;

        $this->tournamentContext()
            ->recordSet($game, 1, 11, 5, ['scorekeeper'])
            ->assertUnprocessable()
            ->assertJsonPath('errors.game.0', TeamTieGameLineupCompleteGuard::MESSAGE);
    }

    public function test_direct_action_rejects_incomplete_lineup(): void
    {
        [$teamTie] = $this->createScheduledTeamTie();
        $game = $this->rubberAt($teamTie, 1)->game;

        try {
            app(RecordGameSetAction::class)($game, [
                'set_number' => 1,
                'player1_score' => 11,
                'player2_score' => 5,
            ]);
            $this->fail('Expected ValidationException was not thrown.');
        } catch (ValidationException $exception) {
            $this->assertSame(
                TeamTieGameLineupCompleteGuard::MESSAGE,
                $exception->errors()['game'][0],
            );
        }

        $this->assertSame(0, GameSet::query()->where('game_id', $game->id)->count());
        $this->assertSame(GameStatus::Pending, $game->fresh()->status);
    }

    public function test_doubles_rubber_without_lineup_rejects_first_set(): void
    {
        [$teamTie] = $this->createScheduledTeamTie();
        $rubber = $this->rubberAt($teamTie, 3);
        $this->assertSame(TeamTieModality::Doubles, $rubber->modality);

        $this->tournamentContext()
            ->recordSet($rubber->game, 1, 11, 5)
            ->assertUnprocessable()
            ->assertJsonPath('errors.game.0', TeamTieGameLineupCompleteGuard::MESSAGE);

        $this->assertSame(0, GameSet::query()->where('game_id', $rubber->game_id)->count());
        $this->assertSame(GameStatus::Pending, $rubber->game->fresh()->status);
    }

    public function test_doubles_rubber_with_complete_lineup_accepts_first_set(): void
    {
        [$teamTie, $entries] = $this->createScheduledTeamTie();
        $rubber = $this->rubberAt($teamTie, 3);
        $this->lineupRubber($this->tournamentContext(), $rubber, $entries);

        $this->tournamentContext()
            ->recordSet($rubber->game, 1, 11, 5)
            ->assertOk();

        $this->assertSame(1, GameSet::query()->where('game_id', $rubber->game_id)->count());
    }

    public function test_doubles_rubber_with_anomalous_incomplete_lineup_rejects_first_set(): void
    {
        [$teamTie, $entries] = $this->createScheduledTeamTie();
        $rubber = $this->rubberAt($teamTie, 3);
        $memberId = (int) CompetitionEntryMember::query()
            ->where('competition_entry_id', $entries[0]->id)
            ->orderBy('member_order')
            ->value('id');

        TeamTieGameMember::query()->create([
            'team_tie_game_id' => $rubber->id,
            'competition_entry_member_id' => $memberId,
            'side' => TeamTieGameSide::Entry1,
            'player_order' => 1,
        ]);

        $this->assertFalse($rubber->fresh()->isLineupComplete());

        $this->tournamentContext()
            ->recordSet($rubber->game, 1, 11, 5)
            ->assertUnprocessable()
            ->assertJsonPath('errors.game.0', TeamTieGameLineupCompleteGuard::MESSAGE);

        $this->assertSame(0, GameSet::query()->where('game_id', $rubber->game_id)->count());
        $this->assertSame(1, TeamTieGameMember::query()->where('team_tie_game_id', $rubber->id)->count());
    }

    public function test_started_rubber_with_incomplete_lineup_rejects_new_sets_and_keeps_state(): void
    {
        [$teamTie] = $this->createScheduledTeamTie();
        $rubber = $this->rubberAt($teamTie, 1);
        $game = $rubber->game;

        GameSet::query()->create([
            'game_id' => $game->id,
            'set_number' => 1,
            'player1_score' => 11,
            'player2_score' => 5,
        ]);
        $game->update([
            'status' => GameStatus::InProgress,
            'winner_entry_id' => null,
            'finished_at' => null,
        ]);
        $teamTie->update(['status' => TeamTieStatus::InProgress]);

        $this->tournamentContext()
            ->recordSet($game->fresh(), 2, 11, 7)
            ->assertUnprocessable()
            ->assertJsonPath('errors.game.0', TeamTieGameLineupCompleteGuard::MESSAGE);

        $game->refresh();
        $this->assertSame(1, GameSet::query()->where('game_id', $game->id)->count());
        $this->assertSame(GameStatus::InProgress, $game->status);
        $this->assertNull($game->winner_entry_id);
        $this->assertSame(TeamTieStatus::InProgress, $teamTie->fresh()->status);
        $this->assertSame(0, $rubber->members()->count());

        $this->tournamentContext()
            ->setTeamTieGameLineup($rubber->fresh(), [
                'entry1_player_ids' => [$this->firstPlayerId($teamTie->entry1()->firstOrFail())],
                'entry2_player_ids' => [$this->firstPlayerId($teamTie->entry2()->firstOrFail())],
            ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['game']);
    }

    public function test_independent_singles_keeps_recording_without_team_lineup(): void
    {
        $setup = $this->tournamentContext()->createPendingSinglesGame();

        $this->tournamentContext()
            ->recordSet($setup['game'], 1, 11, 7)
            ->assertOk()
            ->assertJsonPath('data.status', GameStatus::InProgress->value);
    }

    public function test_independent_doubles_keeps_recording_without_team_lineup(): void
    {
        $setup = $this->tournamentContext()->createPendingDoublesGame();

        $this->tournamentContext()
            ->recordSet($setup['game'], 1, 11, 7)
            ->assertOk()
            ->assertJsonPath('data.status', GameStatus::Finished->value);
    }

    public function test_aligned_rubber_can_finish_and_updates_team_tie_score(): void
    {
        [$teamTie, $entries] = $this->createScheduledTeamTie();
        $context = $this->tournamentContext();
        $rubber = $this->rubberAt($teamTie, 1);
        $this->lineupRubber($context, $rubber, $entries);

        $context->finishGameByEntryViaApi($rubber->game, (int) $teamTie->entry1_id)->assertOk();

        $this->assertSame(GameStatus::Finished, $rubber->game->fresh()->status);
        $context->showTeamTie($teamTie->fresh())
            ->assertOk()
            ->assertJsonPath('data.score.entry1', 1)
            ->assertJsonPath('data.score.entry2', 0);
    }

    public function test_lineup_stays_locked_after_first_aligned_set(): void
    {
        [$teamTie, $entries] = $this->createScheduledTeamTie();
        $context = $this->tournamentContext();
        $rubber = $this->rubberAt($teamTie, 1);
        $this->lineupRubber($context, $rubber, $entries);
        $context->recordSet($rubber->game, 1, 11, 5)->assertOk();

        $entry1 = collect($entries)->firstWhere('id', $teamTie->entry1_id);
        $entry2 = collect($entries)->firstWhere('id', $teamTie->entry2_id);

        $context->setTeamTieGameLineup($rubber->fresh(), [
            'entry1_player_ids' => [$this->playerIds($entry1, 2)[1]],
            'entry2_player_ids' => [$this->firstPlayerId($entry2)],
        ])->assertUnprocessable()
            ->assertJsonValidationErrors(['game']);
    }

    public function test_correction_of_aligned_finished_rubber_still_works(): void
    {
        [$teamTie, $entries] = $this->createScheduledTeamTie();
        $context = $this->tournamentContext();
        $rubber = $this->rubberAt($teamTie, 1);
        $this->lineupRubber($context, $rubber, $entries);
        $context->finishGameByEntryViaApi($rubber->game, (int) $teamTie->entry1_id)->assertOk();

        $context->correctResult($rubber->game->fresh(), 'Error de carga', [
            ['player1_score' => 5, 'player2_score' => 11],
        ])->assertOk();

        $context->showTeamTie($teamTie->fresh())
            ->assertOk()
            ->assertJsonPath('data.score.entry1', 0)
            ->assertJsonPath('data.score.entry2', 1);
    }

    public function test_not_needed_rubber_keeps_its_restriction(): void
    {
        [$teamTie, $entries] = $this->createScheduledTeamTie();
        $context = $this->tournamentContext();

        $this->lineupRubber($context, $this->rubberAt($teamTie, 5), $entries);
        $this->winRubber($context, $teamTie, $entries, 1, (int) $teamTie->entry1_id);
        $this->winRubber($context, $teamTie, $entries, 2, (int) $teamTie->entry1_id);
        $this->winRubber($context, $teamTie, $entries, 3, (int) $teamTie->entry1_id);

        $slotFive = $this->rubberAt($teamTie->fresh(), 5);
        $this->assertSame(GameStatus::NotNeeded, $slotFive->game->fresh()->status);

        $context->recordSet($slotFive->game->fresh(), 1, 11, 5)
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['game'])
            ->assertJsonPath('errors.game.0', 'Este partido ya no es necesario para el enfrentamiento.');
    }

    public function test_bye_game_keeps_its_restriction(): void
    {
        $setup = $this->tournamentContext()->createPendingSinglesGame();
        $setup['game']->update([
            'is_bye' => true,
            'status' => GameStatus::Finished,
            'entry2_id' => null,
            'winner_entry_id' => $setup['game']->entry1_id,
        ]);

        $this->tournamentContext()
            ->recordSet($setup['game']->fresh(), 1, 11, 5)
            ->assertUnprocessable()
            ->assertJsonPath('errors.game.0', 'No se pueden registrar sets en un partido con BYE.');
    }

    /**
     * @return array{0: TeamTie, 1: list<CompetitionEntry>}
     */
    private function createScheduledTeamTie(): array
    {
        $context = $this->tournamentContext();
        $competition = $context->createTeamCompetition(4);
        $entries = $context->registerTeams($competition, 2, 4);
        $group = $context->createGroupWithEntries($competition, $entries);
        $context->generateTeamRoundRobin($group)->assertCreated();

        $teamTie = TeamTie::query()->where('group_id', $group->id)->firstOrFail();
        $teamTie->load(['teamTieGames.game', 'entry1', 'entry2']);

        return [$teamTie, $entries];
    }

    private function rubberAt(TeamTie $teamTie, int $slotOrder): TeamTieGame
    {
        return $teamTie->teamTieGames()->where('slot_order', $slotOrder)->firstOrFail();
    }

    /**
     * @param  list<CompetitionEntry>  $entries
     */
    private function lineupRubber(TournamentTestContext $context, TeamTieGame $rubber, array $entries): void
    {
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
     * @param  list<CompetitionEntry>  $entries
     */
    private function winRubber(
        TournamentTestContext $context,
        TeamTie $teamTie,
        array $entries,
        int $slotOrder,
        int $winnerEntryId,
    ): void {
        $rubber = $this->rubberAt($teamTie->fresh(), $slotOrder);
        $this->lineupRubber($context, $rubber, $entries);
        $context->finishGameByEntryViaApi($rubber->game->fresh(), $winnerEntryId)->assertOk();
    }

    private function firstPlayerId(CompetitionEntry $entry): int
    {
        return (int) CompetitionEntryMember::query()
            ->where('competition_entry_id', $entry->id)
            ->orderBy('member_order')
            ->value('player_id');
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
