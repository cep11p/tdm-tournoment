<?php

namespace Tests\Concurrency\Scenarios;

use App\Enums\GameStatus;
use App\Enums\TeamTieStatus;
use App\Models\Game;
use App\Models\GameSet;
use App\Models\TeamTie;
use App\Models\TeamTieGameMember;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\Test;
use Tests\Concurrency\Support\ActorProcess;

/**
 * SPORT-03: la definición de alineación y el primer set del mismo partido
 * interno no pueden dejar un set persistido con alineación incompleta, ni
 * modificar la alineación después de que el partido haya comenzado.
 */
final class TeamTieLineupSetConcurrencyTest extends ScenarioTestCase
{
    /** Después del lock del TeamTieGame: la alineación ya tiene su bloqueo. */
    private const SQL_LINEUP_HELD = '/^delete from `team_tie_game_members`/';

    /** Después del lock del TeamTieGame de la carga: el set ya tiene sus bloqueos. */
    private const SQL_SET_LINEUP_HELD = '/from `team_tie_game_members` where `team_tie_game_id` = \? order by `id` asc for update/';

    #[Test]
    public function lineup_lock_first_then_first_set_sees_complete_lineup(): void
    {
        $fixtures = $this->fixtures();
        $tournament = $fixtures->tournament();
        $pending = $fixtures->pendingTeamTie($tournament);
        $rubberId = (int) $pending['rubber']->id;
        $gameId = (int) $pending['rubber']->game_id;
        $teamTieId = (int) $pending['teamTie']->id;
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('lineup-holds-lock', pattern: self::SQL_LINEUP_HELD);
        $this->concurrency()->actor('lineup', 'set-lineup', [
            'team_tie_game_id' => $rubberId,
            'entry1_player_ids' => [$pending['entry1PlayerId']],
            'entry2_player_ids' => [$pending['entry2PlayerId']],
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $this->concurrency()->actor('set', 'record-set', [
            'game_id' => $gameId,
            'set_number' => 1,
            'player1_score' => 11,
            'player2_score' => 5,
        ]);
        $this->confirmWaitingIfObservable(
            $this->concurrencyActor('set'),
            'set espera el lock de alineación',
        );

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->captureOutcome('SPORT-03 alineación primero', (int) $tournament->id, $mark, $results);

        $this->assertTrue($results['lineup']->ok(), $results['lineup']->describe());
        $this->assertTrue($results['set']->ok(), $results['set']->describe());
        $this->assertGreaterThan(0, TeamTieGameMember::query()->where('team_tie_game_id', $rubberId)->count());
        $this->assertSame(1, GameSet::query()->where('game_id', $gameId)->count());
        $this->assertSame(GameStatus::Finished, Game::query()->findOrFail($gameId)->status);
        $this->assertSame(TeamTieStatus::InProgress, TeamTie::query()->findOrFail($teamTieId)->status);

        $lateLineup = $this->concurrency()->actor('lineup-after-start', 'set-lineup', [
            'team_tie_game_id' => $rubberId,
            'entry1_player_ids' => [$pending['entry1PlayerId']],
            'entry2_player_ids' => [$pending['entry2PlayerId']],
        ])->wait();

        $this->assertSame(ValidationException::class, $lateLineup->errorClass());
        $this->assertSame(2, TeamTieGameMember::query()->where('team_tie_game_id', $rubberId)->count());
    }

    #[Test]
    public function set_lock_first_rejects_incomplete_lineup_and_allows_later_lineup(): void
    {
        $fixtures = $this->fixtures();
        $tournament = $fixtures->tournament();
        $pending = $fixtures->pendingTeamTie($tournament);
        $rubberId = (int) $pending['rubber']->id;
        $gameId = (int) $pending['rubber']->game_id;
        $teamTieId = (int) $pending['teamTie']->id;
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('set-holds-lineup-lock', pattern: self::SQL_SET_LINEUP_HELD);
        $this->concurrency()->actor('set', 'record-set', [
            'game_id' => $gameId,
            'set_number' => 1,
            'player1_score' => 11,
            'player2_score' => 5,
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $this->concurrency()->actor('lineup', 'set-lineup', [
            'team_tie_game_id' => $rubberId,
            'entry1_player_ids' => [$pending['entry1PlayerId']],
            'entry2_player_ids' => [$pending['entry2PlayerId']],
        ]);

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->captureOutcome('SPORT-03 set primero', (int) $tournament->id, $mark, $results, [
            'set' => [ValidationException::class],
        ]);

        $this->assertSame(ValidationException::class, $results['set']->errorClass());
        $this->assertTrue($results['lineup']->ok(), $results['lineup']->describe());
        $this->assertSame(0, GameSet::query()->where('game_id', $gameId)->count());
        $this->assertSame(GameStatus::Pending, Game::query()->findOrFail($gameId)->status);
        $this->assertSame(TeamTieStatus::Pending, TeamTie::query()->findOrFail($teamTieId)->status);
        $this->assertSame(2, TeamTieGameMember::query()->where('team_tie_game_id', $rubberId)->count());

        $accepted = $this->concurrency()->actor('set-after-lineup', 'record-set', [
            'game_id' => $gameId,
            'set_number' => 1,
            'player1_score' => 11,
            'player2_score' => 5,
        ])->wait();

        $this->assertTrue($accepted->ok(), $accepted->describe());
        $this->assertSame(1, GameSet::query()->where('game_id', $gameId)->count());
        $this->assertSame(GameStatus::Finished, Game::query()->findOrFail($gameId)->status);
    }

    private function concurrencyActor(string $name): ActorProcess
    {
        $property = new \ReflectionProperty($this->concurrency(), 'actors');
        $property->setAccessible(true);
        /** @var array<string, ActorProcess> $actors */
        $actors = $property->getValue($this->concurrency());

        return $actors[$name];
    }
}
