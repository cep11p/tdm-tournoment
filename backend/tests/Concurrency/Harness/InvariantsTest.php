<?php

namespace Tests\Concurrency\Harness;

use App\Models\Group;
use App\Models\Tournament;
use App\Support\PlayingTable\TableAllocationScheduler;
use PHPUnit\Framework\Attributes\Group as TestGroup;
use PHPUnit\Framework\Attributes\Test;
use Tests\Concurrency\ConcurrencyTestCase;
use Tests\Concurrency\Support\ActorResult;
use Tests\Concurrency\Support\Invariants\AllocationState;
use Tests\Concurrency\Support\Invariants\TableAllocationInvariants;
use Tests\Concurrency\Support\Invariants\Violation;

/**
 * Prueba del harness (8C.4), no un escenario de concurrencia de TABLES-3:
 * las fixtures construyen estado real con Actions, y cada verificador de
 * invariantes detecta lo que debe (incluido estado corrompido a propósito
 * con SQL directo sobre tdm_concurrency).
 */
#[TestGroup('harness')]
final class InvariantsTest extends ConcurrencyTestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        $this->truncateAllTables();
    }

    #[Test]
    public function fixtures_build_a_consistent_allocation_with_real_actions(): void
    {
        ['tournament' => $tournament, 'groups' => $groups] = $this->threeSinglesGroupsWithTwoTables();

        $this->assertNotNull($groups[0]->fresh()->playing_table_id);
        $this->assertNotNull($groups[1]->fresh()->playing_table_id);
        $this->assertNull($groups[2]->fresh()->playing_table_id);
        $this->assertNotNull($groups[2]->fresh()->table_queued_at);

        $report = $this->assertTableAllocationInvariants((int) $tournament->id);
        $this->assertTrue($report->fixpoint?->isFixpoint());
        $this->assertSame(['assigned' => [], 'released' => []], $report->fixpoint?->outcome);
    }

    #[Test]
    public function actors_run_the_real_reconciler_action(): void
    {
        ['tournament' => $tournament] = $this->threeSinglesGroupsWithTwoTables();

        $this->concurrency()->actor('reconciler', 'reconcile', ['tournament_id' => (int) $tournament->id]);
        $results = $this->concurrency()->waitAll();

        $this->assertTrue($results['reconciler']->ok(), $results['reconciler']->describe());
        $this->assertSame(['assigned' => [], 'released' => []], $results['reconciler']->result);
        $this->assertTableAllocationInvariants((int) $tournament->id, $results);
    }

    #[Test]
    public function finishing_a_group_through_fixtures_reassigns_its_table(): void
    {
        ['tournament' => $tournament, 'groups' => $groups] = $this->threeSinglesGroupsWithTwoTables();
        $released = (int) $groups[0]->fresh()->playing_table_id;

        $this->fixtures()->finishGroup($groups[0]);

        $this->assertNull($groups[0]->fresh()->playing_table_id);
        $this->assertSame($released, (int) $groups[2]->fresh()->playing_table_id);
        $this->assertTableAllocationInvariants((int) $tournament->id);
    }

    #[Test]
    public function fixpoint_reports_pending_work_before_the_extra_reconciliation_fixes_it(): void
    {
        ['tournament' => $tournament, 'groups' => $groups] = $this->threeSinglesGroupsWithTwoTables();
        $tournamentId = (int) $tournament->id;

        // Falla simulada: el grupo pierde la mesa sin auditoría ni reasignación.
        $this->connection()->table('groups')->where('id', $groups[1]->id)->update([
            'playing_table_id' => null,
            'table_assigned_at' => null,
        ]);

        $report = $this->invariants()->fixpoint($tournamentId);

        $this->assertFalse($report->isFixpoint());
        $this->assertContains('INV7', $this->codes($report->violationsBefore));
        $this->assertContains('Mesas activas libres con grupos esperando sin bloqueo.', array_map(
            static fn ($violation): string => $violation->message,
            $report->pendingBefore,
        ));
        $this->assertNotSame([], $report->changes, 'La reconciliación adicional reasignó la mesa.');
        $this->assertNotSame([], $report->auditEvents);
        $this->assertStringContainsString('Antes de reconciliar — trabajo pendiente detectado', $report->describe());

        // La reasignación no oculta la falla previa: el informe la conserva.
        $codes = $this->codes($report->violations());
        $this->assertContains('INV5', $codes);
        $this->assertContains('INV7', $codes);
    }

    #[Test]
    public function read_only_invariants_detect_corrupted_state_without_modifying_it(): void
    {
        ['tournament' => $tournament, 'groups' => $groups] = $this->threeSinglesGroupsWithTwoTables();
        $tournamentId = (int) $tournament->id;
        $connection = $this->connection();

        $otherTournament = $this->fixtures()->tournament('Otro torneo');
        [$foreignTable] = $this->fixtures()->tables($otherTournament, 1, 9);

        $tableOfFirst = (int) $groups[0]->fresh()->playing_table_id;
        $connection->table('playing_tables')->where('id', $tableOfFirst)->update(['active' => false]);
        $connection->table('groups')->where('id', $groups[1]->id)->update(['table_assigned_at' => null]);
        $connection->table('groups')->where('id', $groups[2]->id)->update([
            'playing_table_id' => $foreignTable->id,
            'table_assigned_at' => now(),
        ]);

        $before = AllocationState::capture($connection, $tournamentId);
        $violations = $this->invariants()->readOnly($tournamentId);
        $after = AllocationState::capture($connection, $tournamentId);

        $codes = $this->codes($violations);
        $this->assertContains('INV2', $codes);
        $this->assertContains('INV3', $codes);
        $this->assertContains('INV4', $codes);
        $this->assertContains('INV7', $codes);
        $this->assertSame([], $before->changesTo($after), 'Las invariantes de solo lectura no deben modificar el estado.');
        $this->assertSame($before->lastActivityId, $after->lastActivityId);
    }

    #[Test]
    public function shared_player_conflict_is_reported_unless_declared_as_supervened(): void
    {
        $fixtures = $this->fixtures();
        $tournament = $fixtures->tournament();
        $singles = $fixtures->singlesCompetition($tournament);
        $doubles = $fixtures->doublesCompetition($tournament);
        [$shared, $a, $b, $c, $d, $e] = $fixtures->players(6);

        $singlesGroup = $fixtures->singlesGroup($singles, [$shared, $a], 'Grupo S');
        $doublesGroup = $fixtures->doublesGroup($doubles, [[$shared, $b], [$c, $d]], 'Grupo D');
        [$first, $second] = $fixtures->tables($tournament, 2);

        // Conflicto forzado: ambos grupos con mesa y el jugador compartido con partidos abiertos.
        $this->connection()->table('groups')->where('id', $singlesGroup->id)->update(['playing_table_id' => $first->id, 'table_assigned_at' => now()]);
        $this->connection()->table('groups')->where('id', $doublesGroup->id)->update(['playing_table_id' => $second->id, 'table_assigned_at' => now()]);

        $invariants = $this->invariants();

        $this->assertContains('INV6', $this->codes($invariants->readOnly((int) $tournament->id)));
        $this->assertNotContains('INV6', $this->codes($invariants->readOnly((int) $tournament->id, [(int) $shared->id])));
    }

    #[Test]
    public function actor_result_invariants_flag_reconcile_failures_and_unexpected_errors(): void
    {
        $invariants = $this->invariants();
        $failedReconcile = $this->actorResult('writer', 'ok', logs: [[
            'level' => 'error',
            'message' => TableAllocationScheduler::FAILURE_LOG_MESSAGE,
        ]]);
        $deadlocked = $this->actorResult('loser', 'error', error: ['class' => 'Illuminate\\Database\\QueryException', 'driver_code' => 1213]);

        $this->assertSame(['INV8'], $this->codes($invariants->actorResults(['writer' => $failedReconcile])));
        $this->assertSame([], $invariants->actorResults(['writer' => $failedReconcile], ['writer' => [TableAllocationInvariants::RECONCILE_FAILURE]]));
        $this->assertSame(['INV9'], $this->codes($invariants->actorResults(['loser' => $deadlocked])));
        $this->assertSame([], $invariants->actorResults(['loser' => $deadlocked], ['loser' => [1213]]));
        $this->assertSame(['INV9'], $this->codes($invariants->actorResults(['dead' => $this->actorResult('dead', 'killed')], ['dead' => [1213]])));
    }

    /**
     * Torneo de singles con tres grupos de tres jugadores, dos mesas y todos
     * acreditados: los dos primeros grupos juegan y el tercero espera.
     *
     * @return array{tournament: Tournament, groups: list<Group>}
     */
    private function threeSinglesGroupsWithTwoTables(): array
    {
        $fixtures = $this->fixtures();
        $tournament = $fixtures->tournament();
        $competition = $fixtures->singlesCompetition($tournament);
        $players = $fixtures->players(9);

        $groups = [
            $fixtures->singlesGroup($competition, array_slice($players, 0, 3), 'Grupo A'),
            $fixtures->singlesGroup($competition, array_slice($players, 3, 3), 'Grupo B'),
            $fixtures->singlesGroup($competition, array_slice($players, 6, 3), 'Grupo C'),
        ];

        $fixtures->tables($tournament, 2);
        $fixtures->checkInAll($competition);

        return ['tournament' => $tournament, 'groups' => $groups];
    }

    /**
     * @param  list<Violation>  $violations
     * @return list<string>
     */
    private function codes(array $violations): array
    {
        return array_values(array_unique(array_map(static fn ($violation): string => $violation->code, $violations)));
    }

    /**
     * @param  array<string, mixed>|null  $error
     * @param  list<array<string, mixed>>  $logs
     */
    private function actorResult(string $actor, string $status, ?array $error = null, array $logs = []): ActorResult
    {
        return new ActorResult($actor, $status, null, $error, null, null, [], $logs, null, 0, '', '');
    }
}
