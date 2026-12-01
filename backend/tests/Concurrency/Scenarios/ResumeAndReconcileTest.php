<?php

namespace Tests\Concurrency\Scenarios;

use App\Models\Group;
use App\Models\PlayingTable;
use App\Models\Tournament;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group as TestGroup;
use PHPUnit\Framework\Attributes\Test;
use Tests\Concurrency\Support\BarrierHook;
use Tests\Concurrency\Support\Scenario\ScenarioOutcome;

/**
 * 8D.5 — Reanudación y reconciliación concurrente (Actions reales:
 * ResumeTableAllocationAction y recálculo manual).
 *
 * Estado inicial (queuedTournament con pausa): A juega en la mesa 1
 * (asignada antes de pausar); B, C y D esperan (prioridad B, C, D); mesas 2
 * y 3 creadas durante la pausa, libres.
 *
 * La reanudación quita la pausa y reconcilia (reconcileLocked) en una sola
 * transacción con el lock del torneo; audita `resumed` con la cantidad de
 * asignaciones que hizo. Resultado esperado: B → mesa 2 y C → mesa 3, una
 * sola vez, en orden de cola.
 */
#[TestGroup('scenario')]
final class ResumeAndReconcileTest extends ScenarioTestCase
{
    /**
     * La reanudación ya quitó la pausa (sin confirmar) y está dentro de
     * reconcileLocked, antes de abrir su vista; X espera el lock del torneo.
     * Orden efectivo: reanudar (con sus asignaciones) → reconciliar.
     */
    #[Test]
    #[DataProvider('repetitions')]
    public function resume_reconciles_inside_its_transaction_while_the_reconciliation_waits(int $repetition): void
    {
        $state = $this->queuedTournament(paused: true);
        $tournamentId = (int) $state['tournament']->id;
        $mark = $this->auditMark();

        $rsInside = $this->concurrency()->barrier('rs-inside-reconcile-locked', pattern: self::SQL_RECONCILE_VIEW);
        $this->concurrency()->actor('rs', 'resume', ['tournament_id' => $tournamentId], [$rsInside]);
        $rsInside->waitUntilArrived();

        $this->assertNotNull($state['tournament']->fresh()->table_assignment_paused_at, 'La quita de la pausa no está confirmada.');

        $x = $this->concurrency()->actor('x', 'recalculate', ['tournament_id' => $tournamentId]);
        $this->confirmWaitingIfObservable($x, 'lock del torneo');

        $rsInside->release();
        $results = $this->concurrency()->waitAll();

        $outcome = $this->captureOutcome('8D.5 reanudar (reconcileLocked) → reconciliar', $tournamentId, $mark, $results);

        $this->assertSame(['assigned' => [], 'released' => []], $results['x']->result);
        $this->assertResumedWithAssignments($state, $outcome, 'resume');
        $this->assertTableAllocationInvariants($tournamentId, $results);
    }

    /**
     * X toma el lock del torneo primero (pausa todavía confirmada): no asigna.
     * La reanudación espera el lock, quita la pausa y hace las asignaciones.
     * Orden efectivo: reconciliar → reanudar.
     */
    #[Test]
    #[DataProvider('repetitions')]
    public function reconciliation_before_the_resume_assigns_nothing_and_the_resume_does(int $repetition): void
    {
        $state = $this->queuedTournament(paused: true);
        $tournamentId = (int) $state['tournament']->id;
        $mark = $this->auditMark();

        $xHolds = $this->concurrency()->barrier('x-holds-tournament', pattern: self::SQL_RECONCILE_VIEW);
        $this->concurrency()->actor('x', 'recalculate', ['tournament_id' => $tournamentId], [$xHolds]);
        $xHolds->waitUntilArrived();

        $rs = $this->concurrency()->actor('rs', 'resume', ['tournament_id' => $tournamentId]);
        $this->confirmWaitingIfObservable($rs, 'lock del torneo');

        $xHolds->release();
        $results = $this->concurrency()->waitAll();

        $outcome = $this->captureOutcome('8D.5 reconciliar → reanudar', $tournamentId, $mark, $results);

        $this->assertSame(['assigned' => [], 'released' => []], $results['x']->result, 'Con la pausa confirmada, X no asigna.');
        $this->assertResumedWithAssignments($state, $outcome, 'resume');
        $this->assertTableAllocationInvariants($tournamentId, $results);
    }

    /**
     * Dos reanudaciones: la primera se detiene antes del COMMIT; la segunda
     * espera el lock y, al obtenerlo, ve el torneo sin pausa y no hace nada
     * (idempotente): una sola auditoría `resumed`.
     */
    #[Test]
    #[DataProvider('repetitions')]
    public function concurrent_resumes_reconcile_and_audit_once(int $repetition): void
    {
        $state = $this->queuedTournament(paused: true);
        $tournamentId = (int) $state['tournament']->id;
        $mark = $this->auditMark();

        $rs1Commits = $this->concurrency()->barrier('rs1-before-commit', on: BarrierHook::ON_COMMITTING);
        $this->concurrency()->actor('rs1', 'resume', ['tournament_id' => $tournamentId], [$rs1Commits]);
        $rs1Commits->waitUntilArrived();

        $rs2 = $this->concurrency()->actor('rs2', 'resume', ['tournament_id' => $tournamentId]);
        $this->confirmWaitingIfObservable($rs2, 'lock del torneo');

        $rs1Commits->release();
        $results = $this->concurrency()->waitAll();

        $outcome = $this->captureOutcome('8D.5 dos reanudaciones', $tournamentId, $mark, $results);

        $this->assertResumedWithAssignments($state, $outcome, 'resume');
        $this->assertTableAllocationInvariants($tournamentId, $results);
    }

    /**
     * @param  array{tournament: Tournament, groups: array<string, Group>, tables: array<int, PlayingTable>}  $state
     */
    private function assertResumedWithAssignments(array $state, ScenarioOutcome $outcome, string $trigger): void
    {
        ['groups' => $groups, 'tables' => $tables] = $state;

        $this->assertNull($state['tournament']->fresh()->table_assignment_paused_at, 'Las asignaciones se reanudan.');
        $this->assertSame((int) $tables[1]->id, $this->tableOf($groups['A']));
        $this->assertSame((int) $tables[2]->id, $this->tableOf($groups['B']), 'Prioridad de cola: B primero.');
        $this->assertSame((int) $tables[3]->id, $this->tableOf($groups['C']));
        $this->assertNull($this->tableOf($groups['D']), 'D sigue esperando.');

        $this->assertSame([
            sprintf('assigned:%d→%d', $groups['B']->id, $tables[2]->id),
            sprintf('assigned:%d→%d', $groups['C']->id, $tables[3]->id),
            'resumed(2)',
        ], $outcome->audit->sequence(), 'Asignaciones (una vez cada una) y una reanudación con assignments_count = 2.');

        foreach ($outcome->audit->of('group.playing_table_assigned') as $event) {
            $this->assertSame($trigger, $event['summary']['trigger']);
        }
    }
}
