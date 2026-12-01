<?php

namespace Tests\Concurrency\Scenarios;

use App\Models\Group;
use App\Models\PlayingTable;
use App\Models\Tournament;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group as TestGroup;
use PHPUnit\Framework\Attributes\Test;
use Tests\Concurrency\Support\BarrierHook;

/**
 * 8D.1 — Dos reconciliaciones simultáneas (recálculo manual, Action real).
 *
 * Estado inicial: A juega en la mesa 1; B, C y D esperan; mesas 2 y 3
 * libres. La cola se fija con marcas de entrada distintas (D antes que B,
 * B antes que C) para que el orden FIFO no coincida con el orden por id.
 *
 * Resultado esperado en todas las intercalaciones: D → mesa 2 y B → mesa 3
 * (posiciones 1 y 2 de la cola), C sigue esperando, una sola reconciliación
 * asigna y la otra no cambia nada.
 */
#[TestGroup('scenario')]
final class SimultaneousReconciliationsTest extends ScenarioTestCase
{
    /**
     * X1 toma el lock del torneo y se detiene antes de leer (vista no
     * abierta); X2 queda esperando ese lock. Orden efectivo: X1 → X2.
     */
    #[Test]
    #[DataProvider('repetitions')]
    public function second_reconciliation_waits_for_the_tournament_lock(int $repetition): void
    {
        $state = $this->fifoQueue();
        $tournamentId = (int) $state['tournament']->id;
        $mark = $this->auditMark();

        $x1Holds = $this->concurrency()->barrier('x1-holds-tournament', pattern: self::SQL_RECONCILE_VIEW);
        $x1 = $this->concurrency()->actor('x1', 'recalculate', ['tournament_id' => $tournamentId], [$x1Holds]);
        $x1Holds->waitUntilArrived();

        $x2 = $this->concurrency()->actor('x2', 'recalculate', ['tournament_id' => $tournamentId]);
        $this->confirmWaitingIfObservable($x2, 'lock del torneo');

        $x1Holds->release();
        $results = $this->concurrency()->waitAll();

        $outcome = $this->captureOutcome('8D.1 X1 con el lock, X2 esperando', $tournamentId, $mark, $results);

        $this->assertSame($state['expected_assigned'], $results['x1']->result['assigned']);
        $this->assertSame([], $results['x2']->result['assigned']);
        $this->assertExpectedAllocation($state, $outcome->audit->sequence());
        $this->assertTableAllocationInvariants($tournamentId, $results);
    }

    /**
     * X1 asigna y se detiene justo antes del COMMIT (con todos sus locks);
     * X2 espera el lock del torneo y, al obtenerlo, lee lo confirmado por X1.
     */
    #[Test]
    #[DataProvider('repetitions')]
    public function second_reconciliation_reads_the_first_one_committed_assignments(int $repetition): void
    {
        $state = $this->fifoQueue();
        $tournamentId = (int) $state['tournament']->id;
        $mark = $this->auditMark();

        $x1Commits = $this->concurrency()->barrier('x1-before-commit', on: BarrierHook::ON_COMMITTING);
        $this->concurrency()->actor('x1', 'recalculate', ['tournament_id' => $tournamentId], [$x1Commits]);
        $x1Commits->waitUntilArrived();

        $this->assertNull($this->tableOf($state['groups']['D']), 'Sin COMMIT de X1 la asignación no es visible.');

        $x2 = $this->concurrency()->actor('x2', 'recalculate', ['tournament_id' => $tournamentId]);
        $this->confirmWaitingIfObservable($x2, 'lock del torneo');

        $x1Commits->release();
        $results = $this->concurrency()->waitAll();

        $outcome = $this->captureOutcome('8D.1 X1 detenido antes del COMMIT, X2 esperando', $tournamentId, $mark, $results);

        $this->assertSame($state['expected_assigned'], $results['x1']->result['assigned']);
        $this->assertSame([], $results['x2']->result['assigned']);
        $this->assertExpectedAllocation($state, $outcome->audit->sequence());
        $this->assertTableAllocationInvariants($tournamentId, $results);
    }

    /**
     * Ambos se detienen justo antes de pedir el lock del torneo y se liberan
     * juntos: el orden lo decide MariaDB (NO determinista). Se verifica que
     * el resultado sí lo sea: una sola reconciliación asigna D y B.
     */
    #[Test]
    #[DataProvider('repetitions')]
    public function racing_reconciliations_produce_the_same_result_in_any_order(int $repetition): void
    {
        $state = $this->fifoQueue();
        $tournamentId = (int) $state['tournament']->id;
        $mark = $this->auditMark();

        $x1Ready = $this->concurrency()->barrier('x1-ready', pattern: self::SQL_TOURNAMENT_LOCK);
        $x2Ready = $this->concurrency()->barrier('x2-ready', pattern: self::SQL_TOURNAMENT_LOCK);
        $this->concurrency()->actor('x1', 'recalculate', ['tournament_id' => $tournamentId], [$x1Ready]);
        $this->concurrency()->actor('x2', 'recalculate', ['tournament_id' => $tournamentId], [$x2Ready]);
        $x1Ready->waitUntilArrived();
        $x2Ready->waitUntilArrived();

        $x1Ready->release();
        $x2Ready->release();
        $results = $this->concurrency()->waitAll();

        $outcome = $this->captureOutcome('8D.1 carrera por el lock del torneo (orden no determinista)', $tournamentId, $mark, $results);
        $this->trace('Asignó: '.($results['x1']->result['assigned'] !== [] ? 'x1' : 'x2'));

        $assignments = [$results['x1']->result['assigned'], $results['x2']->result['assigned']];
        sort($assignments);
        $this->assertSame([[], $state['expected_assigned']], $assignments, 'Una sola reconciliación asigna; la otra no cambia nada.');
        $this->assertExpectedAllocation($state, $outcome->audit->sequence());
        $this->assertTableAllocationInvariants($tournamentId, $results);
    }

    /**
     * Cola FIFO explícita: D entró primero, luego B y luego C (marcas de
     * entrada distintas, como si se hubieran vuelto elegibles en distintos
     * momentos), distinta del orden por id (B < C < D).
     *
     * @return array{tournament: Tournament, groups: array<string, Group>, tables: array<int, PlayingTable>, expected_assigned: list<int>}
     */
    private function fifoQueue(): array
    {
        $state = $this->queuedTournament();
        $base = now()->subMinute();

        foreach (['D' => 0, 'B' => 10, 'C' => 20] as $letter => $offset) {
            $this->connection()->table('groups')->where('id', $state['groups'][$letter]->id)
                ->update(['table_queued_at' => $base->copy()->addSeconds($offset)]);
        }

        $state['expected_assigned'] = [(int) $state['groups']['D']->id, (int) $state['groups']['B']->id];

        return $state;
    }

    /**
     * @param  array{groups: array<string, Group>, tables: array<int, PlayingTable>}  $state
     * @param  list<string>  $auditSequence
     */
    private function assertExpectedAllocation(array $state, array $auditSequence): void
    {
        ['groups' => $groups, 'tables' => $tables] = $state;

        $this->assertSame((int) $tables[1]->id, $this->tableOf($groups['A']), 'A conserva la mesa 1.');
        $this->assertSame((int) $tables[2]->id, $this->tableOf($groups['D']), 'D (primero en la cola) recibe la mesa libre de menor número.');
        $this->assertSame((int) $tables[3]->id, $this->tableOf($groups['B']));
        $this->assertNull($this->tableOf($groups['C']), 'C sigue esperando.');
        $this->assertNotNull($groups['C']->fresh()->table_queued_at);

        $this->assertSame([
            sprintf('assigned:%d→%d', $groups['D']->id, $tables[2]->id),
            sprintf('assigned:%d→%d', $groups['B']->id, $tables[3]->id),
        ], $auditSequence, 'Exactamente dos asignaciones auditadas, en orden FIFO.');
    }
}
