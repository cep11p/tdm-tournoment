<?php

namespace Tests\Concurrency\Scenarios;

use App\Models\Group;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group as TestGroup;
use PHPUnit\Framework\Attributes\Test;
use Tests\Concurrency\Support\BarrierHook;
use Tests\Concurrency\Support\Scenario\AuditTrail;

/**
 * 8D.4 — Pausa de la asignación y reconciliación concurrente (Actions
 * reales: PauseTableAllocationAction y recálculo manual).
 *
 * Estado inicial (ScenarioTestCase::queuedTournament): A juega en la mesa 1;
 * B, C y D esperan (prioridad B, C, D); mesas 2 y 3 libres; sin pausa.
 *
 * Ambas operaciones toman primero el lock del torneo, así que el resultado
 * debe ser el de su orden efectivo: reconciliar y luego pausar (B y C
 * asignados), o pausar y luego reconciliar (ninguna asignación). La pausa no
 * deshace asignaciones confirmadas antes.
 */
#[TestGroup('scenario')]
final class PauseAndReconcileTest extends ScenarioTestCase
{
    /**
     * Orden efectivo reconciliar → pausar: X asigna y se detiene antes del
     * COMMIT; la pausa espera el lock del torneo.
     */
    #[Test]
    #[DataProvider('repetitions')]
    public function reconciliation_committed_before_the_pause_keeps_its_assignments(int $repetition): void
    {
        $state = $this->queuedTournament();
        $tournamentId = (int) $state['tournament']->id;
        $mark = $this->auditMark();

        $xCommits = $this->concurrency()->barrier('x-before-commit', on: BarrierHook::ON_COMMITTING);
        $this->concurrency()->actor('x', 'recalculate', ['tournament_id' => $tournamentId], [$xCommits]);
        $xCommits->waitUntilArrived();

        $p = $this->concurrency()->actor('p', 'pause', ['tournament_id' => $tournamentId]);
        $this->confirmWaitingIfObservable($p, 'lock del torneo');

        $xCommits->release();
        $results = $this->concurrency()->waitAll();

        $outcome = $this->captureOutcome('8D.4 reconciliar → pausar', $tournamentId, $mark, $results);
        ['groups' => $groups, 'tables' => $tables] = $state;

        $this->assertSame([(int) $groups['B']->id, (int) $groups['C']->id], $results['x']->result['assigned']);
        $this->assertNotNull($state['tournament']->fresh()->table_assignment_paused_at);
        $this->assertSame((int) $tables[1]->id, $this->tableOf($groups['A']), 'Las mesas ocupadas siguen ocupadas.');
        $this->assertSame((int) $tables[2]->id, $this->tableOf($groups['B']));
        $this->assertSame((int) $tables[3]->id, $this->tableOf($groups['C']));
        $this->assertSame([
            sprintf('assigned:%d→%d', $groups['B']->id, $tables[2]->id),
            sprintf('assigned:%d→%d', $groups['C']->id, $tables[3]->id),
            'paused',
        ], $outcome->audit->sequence(), 'Las asignaciones se auditan antes que la pausa.');

        $this->assertTableAllocationInvariants($tournamentId, $results);

        // Con la pausa confirmada, una mesa liberada no se reasigna.
        $this->fixtures()->finishGroup($groups['A']);
        $this->assertNull($this->tableOf($groups['A']));
        $this->assertNull($this->tableOf($groups['D']), 'Con la pausa, D no recibe la mesa liberada.');
        $this->assertSame(
            [sprintf('released:%d', $groups['A']->id)],
            array_slice(AuditTrail::since($this->connection(), $tournamentId, $mark)->sequence(), 3),
        );
        $this->assertTableAllocationInvariants($tournamentId);
    }

    /**
     * Orden efectivo pausar → reconciliar: la pausa se detiene antes del
     * COMMIT con el lock del torneo; X espera y, al obtenerlo, ve la pausa
     * confirmada y no asigna. La cola se conserva.
     */
    #[Test]
    #[DataProvider('repetitions')]
    public function reconciliation_after_the_pause_assigns_nothing_and_keeps_the_queue(int $repetition): void
    {
        $state = $this->queuedTournament();
        $tournamentId = (int) $state['tournament']->id;
        ['groups' => $groups, 'tables' => $tables] = $state;
        $queuedBefore = $this->queuedAt($groups);
        $mark = $this->auditMark();

        $pCommits = $this->concurrency()->barrier('p-before-commit', on: BarrierHook::ON_COMMITTING);
        $this->concurrency()->actor('p', 'pause', ['tournament_id' => $tournamentId], [$pCommits]);
        $pCommits->waitUntilArrived();

        $x = $this->concurrency()->actor('x', 'recalculate', ['tournament_id' => $tournamentId]);
        $this->confirmWaitingIfObservable($x, 'lock del torneo');

        $pCommits->release();
        $results = $this->concurrency()->waitAll();

        $outcome = $this->captureOutcome('8D.4 pausar → reconciliar', $tournamentId, $mark, $results);

        $this->assertSame(['assigned' => [], 'released' => []], $results['x']->result);
        $this->assertNotNull($state['tournament']->fresh()->table_assignment_paused_at);
        $this->assertSame((int) $tables[1]->id, $this->tableOf($groups['A']), 'A conserva su mesa.');

        foreach (['B', 'C', 'D'] as $letter) {
            $this->assertNull($this->tableOf($groups[$letter]), "{$letter} no recibe mesa con la pausa confirmada.");
        }

        $this->assertSame($queuedBefore, $this->queuedAt($groups), 'La cola se conserva sin cambios.');
        $this->assertSame(['paused'], $outcome->audit->sequence());
        $this->assertTableAllocationInvariants($tournamentId, $results);
    }

    /**
     * @param  array<string, Group>  $groups
     * @return array<string, string|null>
     */
    private function queuedAt(array $groups): array
    {
        return array_map(static fn ($group): ?string => $group->fresh()->table_queued_at?->toDateTimeString(), $groups);
    }
}
