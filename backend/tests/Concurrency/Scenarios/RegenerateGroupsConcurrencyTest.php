<?php

namespace Tests\Concurrency\Scenarios;

use App\Enums\GameStatus;
use App\Enums\TeamTieStatus;
use App\Models\Game;
use App\Models\Group;
use App\Models\TeamTie;
use App\Models\TeamTieGame;
use App\Models\TeamTieGameMember;
use App\Support\TeamTie\TeamTieRubberLifecycleGuard;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use Tests\Concurrency\Support\Wait;

/**
 * R2. Un resultado o un lineup confirmado después de los guards previos y
 * antes del lock del grupo no puede perderse al regenerar. La regeneración
 * rechaza y revierte. Cubre el motor de mesas apagado y encendido.
 */
final class RegenerateGroupsConcurrencyTest extends ScenarioTestCase
{
    /** Primera sentencia de la transacción. La barrera dispara antes de ejecutarla. */
    private const SQL_BEFORE_LOCKS = '/^select \* from `tournaments` where `tournaments`\.`id` = \? limit 1 for update$/';

    /** Después del lock del torneo y antes del lock de los grupos. No coincide con el exists() previo. */
    private const SQL_INSIDE_BEFORE_GROUP_LOCK = '/^select [^e].*from `groups` where `groups`\.`competition_id` = \?/';

    /**
     * @return array<string, array{bool}>
     */
    public static function allocationModes(): array
    {
        return [
            'motor apagado' => [false],
            'motor encendido' => [true],
        ];
    }

    #[Test]
    #[DataProvider('allocationModes')]
    public function finished_singles_game_keeps_its_group_if_the_set_commits_before_the_locks(bool $tableAllocationEnabled): void
    {
        $this->assertSinglesGameKeepsItsGroup(self::SQL_BEFORE_LOCKS, 'R2 singles antes de los locks', $tableAllocationEnabled);
    }

    #[Test]
    #[DataProvider('allocationModes')]
    public function finished_singles_game_keeps_its_group_if_the_set_commits_inside_the_transaction(bool $tableAllocationEnabled): void
    {
        $this->assertSinglesGameKeepsItsGroup(self::SQL_INSIDE_BEFORE_GROUP_LOCK, 'R2 singles con el torneo bloqueado', $tableAllocationEnabled);
    }

    #[Test]
    #[DataProvider('allocationModes')]
    public function started_team_tie_keeps_its_group_if_it_starts_before_the_locks(bool $tableAllocationEnabled): void
    {
        $this->assertTeamTieKeepsItsGroup(self::SQL_BEFORE_LOCKS, 'R2 equipos antes de los locks', $tableAllocationEnabled);
    }

    #[Test]
    #[DataProvider('allocationModes')]
    public function started_team_tie_keeps_its_group_if_it_starts_inside_the_transaction(bool $tableAllocationEnabled): void
    {
        $this->assertTeamTieKeepsItsGroup(self::SQL_INSIDE_BEFORE_GROUP_LOCK, 'R2 equipos con el torneo bloqueado', $tableAllocationEnabled);
    }

    #[Test]
    #[DataProvider('allocationModes')]
    public function confirmed_lineup_survives_if_it_commits_before_the_locks(bool $tableAllocationEnabled): void
    {
        $this->assertLineupSurvives(self::SQL_BEFORE_LOCKS, 'R2 lineup antes de los locks', $tableAllocationEnabled);
    }

    #[Test]
    #[DataProvider('allocationModes')]
    public function confirmed_lineup_survives_if_it_commits_inside_the_transaction(bool $tableAllocationEnabled): void
    {
        $this->assertLineupSurvives(self::SQL_INSIDE_BEFORE_GROUP_LOCK, 'R2 lineup con el torneo bloqueado', $tableAllocationEnabled);
    }

    #[Test]
    #[DataProvider('allocationModes')]
    public function pending_competition_can_be_regenerated(bool $tableAllocationEnabled): void
    {
        $fixtures = $this->fixtures();
        $tournament = $fixtures->tournament();
        $competition = $fixtures->singlesCompetition($tournament);
        $group = $fixtures->singlesGroup($competition, $fixtures->players(3), 'Grupo');
        $gameId = (int) Game::query()->where('group_id', $group->id)->orderBy('id')->value('id');
        $groupId = (int) $group->id;
        $mark = $this->auditMark();

        $result = $this->concurrency()->actor('regen', 'regenerate-groups', [
            'competition_id' => (int) $competition->id,
            'groups_count' => 1,
            'table_allocation_enabled' => $tableAllocationEnabled,
        ])->wait();

        $this->captureOutcome(
            'R2 regeneración pendiente '.($tableAllocationEnabled ? 'motor encendido' : 'motor apagado'),
            (int) $tournament->id,
            $mark,
            ['regen' => $result],
        );
        $this->assertTrue($result->ok(), $result->describe());
        $this->assertSame($tableAllocationEnabled, $result->result['table_allocation_enabled']);
        $this->assertNull(Group::query()->find($groupId));
        $this->assertNull(Game::query()->find($gameId));
        $this->assertTrue(Group::query()->where('competition_id', $competition->id)->exists());
        $this->assertFalse(
            Game::query()->where('competition_id', $competition->id)->whereNull('group_id')->exists(),
        );
        $this->assertSame(
            0,
            Game::query()
                ->where('competition_id', $competition->id)
                ->whereIn('status', [GameStatus::InProgress->value, GameStatus::Finished->value])
                ->count(),
        );
    }

    private function assertSinglesGameKeepsItsGroup(string $pauseAt, string $scenario, bool $tableAllocationEnabled): void
    {
        $fixtures = $this->fixtures();
        $tournament = $fixtures->tournament();
        $competition = $fixtures->singlesCompetition($tournament);
        $group = $fixtures->singlesGroup($competition, $fixtures->players(3), 'Grupo');
        $game = Game::query()->where('group_id', $group->id)->orderBy('id')->firstOrFail();
        $groupId = (int) $group->id;
        $gameId = (int) $game->id;
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('regen-paused', pattern: $pauseAt);
        $this->concurrency()->actor('regen', 'regenerate-groups', [
            'competition_id' => (int) $competition->id,
            'groups_count' => 1,
            'table_allocation_enabled' => $tableAllocationEnabled,
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $this->concurrency()->actor('set', 'record-set', [
            'game_id' => $gameId,
            'set_number' => 1,
            'player1_score' => 11,
            'player2_score' => 0,
            'table_allocation_enabled' => $tableAllocationEnabled,
        ]);
        Wait::until(
            fn (): ?bool => Game::query()->find($gameId)?->status === GameStatus::Finished ? true : null,
            10.0,
            'set confirmado',
        );
        $this->assertSame($groupId, (int) Game::query()->findOrFail($gameId)->group_id);

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->captureOutcome($this->scenarioName($scenario, $tableAllocationEnabled), (int) $tournament->id, $mark, $results, [
            'regen' => [ValidationException::class],
        ]);
        $this->assertSame($tableAllocationEnabled, $results['set']->result['table_allocation_enabled']);

        $kept = Game::query()->find($gameId);

        $this->assertNotNull($kept);
        $this->assertSame(GameStatus::Finished, $kept->status);
        $this->assertSame($groupId, (int) $kept->group_id);
    }

    private function assertTeamTieKeepsItsGroup(string $pauseAt, string $scenario, bool $tableAllocationEnabled): void
    {
        $fixtures = $this->fixtures();
        $tournament = $fixtures->tournament();
        $pending = $fixtures->pendingTeamTie($tournament);
        $groupId = (int) $pending['group']->id;
        $teamTieId = (int) $pending['teamTie']->id;
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('regen-paused', pattern: $pauseAt);
        $this->concurrency()->actor('regen', 'regenerate-groups', [
            'competition_id' => (int) $pending['competition']->id,
            'groups_count' => 1,
            'table_allocation_enabled' => $tableAllocationEnabled,
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $start = $this->concurrency()->actor('start', 'start-team-tie', [
            'team_tie_game_id' => (int) $pending['rubber']->id,
            'entry1_player_ids' => [$pending['entry1PlayerId']],
            'entry2_player_ids' => [$pending['entry2PlayerId']],
            'table_allocation_enabled' => $tableAllocationEnabled,
        ])->wait();
        $this->assertTrue($start->ok(), $start->describe());
        $this->assertSame($tableAllocationEnabled, $start->result['table_allocation_enabled']);
        $this->assertSame(TeamTieStatus::InProgress, TeamTie::query()->findOrFail($teamTieId)->status);
        $this->assertSame($groupId, (int) TeamTie::query()->findOrFail($teamTieId)->group_id);

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->captureOutcome($this->scenarioName($scenario, $tableAllocationEnabled), (int) $tournament->id, $mark, $results, [
            'regen' => [ValidationException::class],
        ]);

        $kept = TeamTie::query()->find($teamTieId);

        $this->assertNotNull($kept);
        $this->assertSame(TeamTieStatus::InProgress, $kept->status);
        $this->assertSame($groupId, (int) $kept->group_id);
        $this->assertTrue(
            TeamTieGame::query()->where('team_tie_id', $teamTieId)->where('game_id', (int) $start->result['game_id'])->exists(),
        );
    }

    private function assertLineupSurvives(string $pauseAt, string $scenario, bool $tableAllocationEnabled): void
    {
        $fixtures = $this->fixtures();
        $tournament = $fixtures->tournament();
        $pending = $fixtures->pendingTeamTie($tournament);
        $groupId = (int) $pending['group']->id;
        $teamTieId = (int) $pending['teamTie']->id;
        $rubberId = (int) $pending['rubber']->id;
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('regen-paused', pattern: $pauseAt);
        $this->concurrency()->actor('regen', 'regenerate-groups', [
            'competition_id' => (int) $pending['competition']->id,
            'groups_count' => 1,
            'table_allocation_enabled' => $tableAllocationEnabled,
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $lineup = $this->concurrency()->actor('lineup', 'set-lineup', [
            'team_tie_game_id' => $rubberId,
            'entry1_player_ids' => [$pending['entry1PlayerId']],
            'entry2_player_ids' => [$pending['entry2PlayerId']],
            'table_allocation_enabled' => $tableAllocationEnabled,
        ])->wait();
        $this->assertTrue($lineup->ok(), $lineup->describe());
        $this->assertSame($tableAllocationEnabled, $lineup->result['table_allocation_enabled']);
        $this->assertGreaterThan(0, TeamTieGameMember::query()->where('team_tie_game_id', $rubberId)->count());

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->captureOutcome($this->scenarioName($scenario, $tableAllocationEnabled), (int) $tournament->id, $mark, $results, [
            'regen' => [ValidationException::class],
        ]);
        $this->assertStringContainsString(TeamTieRubberLifecycleGuard::LINEUPS_MESSAGE, (string) $results['regen']->error['message']);

        $kept = TeamTie::query()->find($teamTieId);

        $this->assertNotNull($kept);
        $this->assertSame(TeamTieStatus::Pending, $kept->status);
        $this->assertSame($groupId, (int) $kept->group_id);
        $this->assertGreaterThan(0, TeamTieGameMember::query()->where('team_tie_game_id', $rubberId)->count());
    }

    private function scenarioName(string $scenario, bool $tableAllocationEnabled): string
    {
        return $scenario.' ('.($tableAllocationEnabled ? 'motor encendido' : 'motor apagado').')';
    }
}
