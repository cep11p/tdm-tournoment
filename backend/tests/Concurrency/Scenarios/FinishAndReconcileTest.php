<?php

namespace Tests\Concurrency\Scenarios;

use App\Enums\GameStatus;
use App\Models\Game;
use App\Models\Group;
use App\Models\PlayingTable;
use App\Models\Tournament;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group as TestGroup;
use PHPUnit\Framework\Attributes\Test;
use Tests\Concurrency\Support\BarrierHook;
use Tests\Concurrency\Support\Scenario\ScenarioOutcome;

/**
 * 8D.3 — Resultado final de un grupo y reconciliación concurrente.
 *
 * Estado inicial: G1 juega en la única mesa con un solo partido abierto
 * (L); G2 espera en la cola. Actores: R carga el set que finaliza L
 * (RecordGameSetAction, que reconcilia después de su commit en el mismo
 * proceso) y X ejecuta un recálculo manual.
 *
 * Resultado esperado: L finalizado con su set; G1 libera la mesa y G2 la
 * recibe; una liberación y una asignación auditadas, sin duplicados.
 */
#[TestGroup('scenario')]
final class FinishAndReconcileTest extends ScenarioTestCase
{
    private const SQL_RECORD_SET_GROUP_LOCK = '/^select \* from `groups` where `groups`.`id` = \? limit 1 lock in share mode$/';

    /**
     * Vista vieja: R escribe el resultado y se detiene antes del COMMIT
     * (tiene el grupo en modo compartido). X toma el lock del torneo y abre
     * su vista ANTES del commit de R; al pedir el grupo en exclusivo espera a
     * R. Al confirmarse R, X ve a G1 todavía abierto y no cambia nada; la
     * reconciliación posterior al commit de R espera a X y hace el trabajo.
     */
    #[Test]
    #[DataProvider('repetitions')]
    public function reconciliation_with_a_view_older_than_the_result_leaves_the_work_to_the_post_commit_reconciliation(int $repetition): void
    {
        $state = $this->groupFinishingWithAnotherWaiting();
        $tournamentId = (int) $state['tournament']->id;
        $mark = $this->auditMark();

        $rCommits = $this->concurrency()->barrier('r-before-commit', on: BarrierHook::ON_COMMITTING);
        $xViewOpen = $this->concurrency()->barrier('x-view-open', pattern: self::SQL_RECONCILE_GROUP_LOCK);

        $this->concurrency()->actor('r', 'record-set', $this->finalSet($state['last']), [$rCommits]);
        $rCommits->waitUntilArrived();
        $this->assertSame(GameStatus::Pending, $state['last']->fresh()->status, 'Resultado de R sin confirmar.');

        $x = $this->concurrency()->actor('x', 'recalculate', ['tournament_id' => $tournamentId], [$xViewOpen]);
        $xViewOpen->waitUntilArrived();

        $xViewOpen->release();
        $this->confirmWaitingIfObservable($x, 'grupo G1 en modo compartido por R');

        $rCommits->release();
        $results = $this->concurrency()->waitAll();

        $outcome = $this->captureOutcome('8D.3 vista de X anterior al commit de R', $tournamentId, $mark, $results);

        $this->assertSame(['assigned' => [], 'released' => []], $results['x']->result, 'X no ve el resultado de R.');
        $this->assertFinishedAndReassigned($state, $outcome, 'automatic');
        $this->assertTableAllocationInvariants($tournamentId, $results);
    }

    /**
     * X tiene el lock del torneo sin vista abierta; R confirma el resultado
     * (no necesita ese lock) y su reconciliación posterior queda esperando a
     * X. X abre su vista después del commit de R y hace el trabajo; la
     * reconciliación de R no cambia nada.
     */
    #[Test]
    #[DataProvider('repetitions')]
    public function reconciliation_opening_its_view_after_the_result_does_the_work(int $repetition): void
    {
        $state = $this->groupFinishingWithAnotherWaiting();
        $tournamentId = (int) $state['tournament']->id;
        $mark = $this->auditMark();

        $xHolds = $this->concurrency()->barrier('x-holds-tournament', pattern: self::SQL_RECONCILE_VIEW);
        $rReconciles = $this->concurrency()->barrier('r-before-reconcile', pattern: self::SQL_TOURNAMENT_LOCK);

        $this->concurrency()->actor('x', 'recalculate', ['tournament_id' => $tournamentId], [$xHolds]);
        $xHolds->waitUntilArrived();

        $r = $this->concurrency()->actor('r', 'record-set', $this->finalSet($state['last']), [$rReconciles]);
        $rReconciles->waitUntilArrived();
        $this->assertSame(GameStatus::Finished, $state['last']->fresh()->status, 'Resultado de R confirmado antes de su reconciliación.');

        $rReconciles->release();
        $this->confirmWaitingIfObservable($r, 'lock del torneo tomado por X');

        $xHolds->release();
        $results = $this->concurrency()->waitAll();

        $outcome = $this->captureOutcome('8D.3 X con el lock, R confirma y espera', $tournamentId, $mark, $results);

        $this->assertSame([(int) $state['g2']->id], $results['x']->result['assigned']);
        $this->assertSame([(int) $state['g1']->id], $results['x']->result['released']);
        $this->assertFinishedAndReassigned($state, $outcome, 'manual_recalculation');
        $this->assertTableAllocationInvariants($tournamentId, $results);
    }

    /**
     * @return array{tournament: Tournament, g1: Group, g2: Group, table: PlayingTable, last: Game}
     */
    private function groupFinishingWithAnotherWaiting(): array
    {
        $fixtures = $this->fixtures();
        $tournament = $fixtures->tournament();
        $competition = $fixtures->singlesCompetition($tournament);
        $players = $fixtures->players(6);

        $g1 = $fixtures->singlesGroup($competition, array_slice($players, 0, 3), 'Grupo 1');
        $g2 = $fixtures->singlesGroup($competition, array_slice($players, 3, 3), 'Grupo 2');
        [$table] = $fixtures->tables($tournament, 1);
        $fixtures->checkInAll($competition);

        $games = $fixtures->openGames($g1);

        foreach ($games->slice(0, -1) as $game) {
            $fixtures->finishGame($game);
        }

        $last = $games->last();

        $this->assertSame((int) $table->id, $this->tableOf($g1), 'Estado inicial: G1 juega en la mesa.');
        $this->assertCount(1, $fixtures->openGames($g1), 'Estado inicial: G1 con un solo partido abierto.');
        $this->assertNull($this->tableOf($g2));
        $this->assertNotNull($g2->fresh()->table_queued_at, 'Estado inicial: G2 espera.');

        return ['tournament' => $tournament, 'g1' => $g1, 'g2' => $g2, 'table' => $table, 'last' => $last];
    }

    /**
     * @return array<string, int>
     */
    private function finalSet(Game $game): array
    {
        return ['game_id' => (int) $game->id, 'set_number' => 1, 'player1_score' => 11, 'player2_score' => 7];
    }

    /**
     * @param  array{g1: Group, g2: Group, table: PlayingTable, last: Game}  $state
     */
    private function assertFinishedAndReassigned(array $state, ScenarioOutcome $outcome, string $trigger): void
    {
        $last = $state['last']->fresh('sets');
        $this->assertSame(GameStatus::Finished, $last->status, 'El resultado se conserva.');
        $this->assertSame((int) $last->entry1_id, (int) $last->winner_entry_id);
        $this->assertCount(1, $last->sets);
        $this->assertSame(11, (int) $last->sets->first()->player1_score);

        $g1 = $state['g1']->fresh();
        $this->assertNull($g1->playing_table_id, 'G1 libera la mesa.');
        $this->assertNull($g1->table_queued_at);
        $this->assertSame((int) $state['table']->id, $this->tableOf($state['g2']), 'G2 recibe la mesa.');

        $this->assertSame([
            sprintf('released:%d', $state['g1']->id),
            sprintf('assigned:%d→%d', $state['g2']->id, $state['table']->id),
        ], $outcome->audit->sequence(), 'Una liberación y una asignación, sin duplicados.');

        foreach ($outcome->audit->events as $event) {
            $this->assertSame($trigger, $event['summary']['trigger'] ?? null);
        }

        $this->assertSame('completed', $outcome->audit->of('group.playing_table_released')[0]['summary']['reason']);
    }
}
