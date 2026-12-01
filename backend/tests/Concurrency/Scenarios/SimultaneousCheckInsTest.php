<?php

namespace Tests\Concurrency\Scenarios;

use App\Models\Competition;
use App\Models\Group;
use App\Models\Player;
use App\Models\PlayingTable;
use App\Models\Tournament;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group as TestGroup;
use PHPUnit\Framework\Attributes\Test;
use Tests\Concurrency\Support\ActorProcess;
use Tests\Concurrency\Support\Barrier;
use Tests\Concurrency\Support\Scenario\ScenarioOutcome;

/**
 * 8D.2 — Acreditaciones simultáneas (Action real de acreditación, que
 * reconcilia inmediatamente en el mismo proceso).
 *
 * Estado inicial: una mesa libre; G1 (id menor) y G2 con todos sus
 * integrantes acreditados salvo uno cada uno (P1 en G1, P2 en G2). Ninguno
 * es elegible ni está en la cola.
 *
 * Distinción observada: un grupo se vuelve ELEGIBLE cuando se confirma la
 * acreditación que le faltaba (autocommit); ENTRA EN LA COLA cuando una
 * reconciliación lo ve elegible y escribe table_queued_at. La prioridad es
 * (table_queued_at, id), no el orden de las acreditaciones.
 */
#[TestGroup('scenario')]
final class SimultaneousCheckInsTest extends ScenarioTestCase
{
    /**
     * Ambas acreditaciones se confirman antes de que cualquiera de las dos
     * reconciliaciones tome el lock del torneo; P2 se acredita primero.
     * Resultado: la primera reconciliación ve a los dos elegibles y los
     * encola con la misma marca; por desempate de id gana G1, aunque G2 se
     * volvió elegible antes.
     */
    #[Test]
    #[DataProvider('repetitions')]
    public function both_groups_become_eligible_before_either_reconciliation(int $repetition): void
    {
        $state = $this->twoGroupsPendingCheckIn();
        $tournamentId = (int) $state['tournament']->id;
        $mark = $this->auditMark();

        $c2Reconciles = $this->concurrency()->barrier('c2-before-reconcile', pattern: self::SQL_TOURNAMENT_LOCK);
        $c1Reconciles = $this->concurrency()->barrier('c1-before-reconcile', pattern: self::SQL_TOURNAMENT_LOCK);

        $this->checkInActor('c2', $state, 'p2', [$c2Reconciles]);
        $c2Reconciles->waitUntilArrived();
        $this->checkInActor('c1', $state, 'p1', [$c1Reconciles]);
        $c1Reconciles->waitUntilArrived();

        // Elegibles (acreditaciones confirmadas) pero todavía fuera de la cola.
        $this->assertAllMembersCheckedIn($state);
        $this->assertNull($state['g1']->fresh()->table_queued_at);
        $this->assertNull($state['g2']->fresh()->table_queued_at);

        $c1Reconciles->release();
        $this->concurrency()->actors()['c1']->wait();
        $c2Reconciles->release();
        $results = $this->concurrency()->waitAll();

        $outcome = $this->captureOutcome('8D.2 dos elegibles antes de reconciliar', $tournamentId, $mark, $results);

        $g1 = $state['g1']->fresh();
        $g2 = $state['g2']->fresh();
        $this->assertSame((int) $state['table']->id, (int) $g1->playing_table_id, 'Gana G1 por desempate de id.');
        $this->assertNull($g2->playing_table_id);
        $this->assertEquals($g1->table_queued_at, $g2->table_queued_at, 'Entraron a la cola en la misma reconciliación.');
        $this->assertSingleAssignment($outcome, $g1, $state['table']);
        $this->assertTableAllocationInvariants($tournamentId, $results);
    }

    /**
     * La acreditación de G1 y su reconciliación terminan antes de que se
     * confirme la de G2. G1 entra a la cola y recibe la mesa; G2 entra
     * después y espera.
     */
    #[Test]
    #[DataProvider('repetitions')]
    public function first_check_in_reconciles_before_the_second_commits(int $repetition): void
    {
        $this->assertQueueOrderFollowsReconciliationOrder(first: 'g1', second: 'g2');
    }

    /**
     * Simétrico: G2 (id mayor) se acredita y reconcilia primero, y recibe la
     * mesa. La prioridad depende del momento de entrada a la cola, no del id.
     */
    #[Test]
    #[DataProvider('repetitions')]
    public function queue_priority_follows_the_reconciliation_order_not_the_group_id(int $repetition): void
    {
        $this->assertQueueOrderFollowsReconciliationOrder(first: 'g2', second: 'g1');
    }

    private function assertQueueOrderFollowsReconciliationOrder(string $first, string $second): void
    {
        $state = $this->twoGroupsPendingCheckIn();
        $tournamentId = (int) $state['tournament']->id;
        $mark = $this->auditMark();
        $playerOf = ['g1' => 'p1', 'g2' => 'p2'];

        // El segundo se detiene antes de escribir su acreditación.
        $secondWrites = $this->concurrency()->barrier("{$second}-before-check-in", pattern: self::SQL_CHECK_IN_UPDATE);
        $this->checkInActor($second, $state, $playerOf[$second], [$secondWrites]);
        $secondWrites->waitUntilArrived();

        $firstResult = $this->checkInActor($first, $state, $playerOf[$first])->wait();
        $this->assertTrue($firstResult->ok(), $firstResult->describe());
        $this->assertSame((int) $state['table']->id, (int) $state[$first]->fresh()->playing_table_id);
        $this->assertNull($state[$second]->fresh()->table_queued_at, 'El segundo todavía no es elegible.');

        $secondWrites->release();
        $results = $this->concurrency()->waitAll();

        $outcome = $this->captureOutcome("8D.2 {$first} reconcilia antes de que {$second} se acredite", $tournamentId, $mark, $results);

        $winner = $state[$first]->fresh();
        $waiting = $state[$second]->fresh();
        $this->assertAllMembersCheckedIn($state);
        $this->assertSame((int) $state['table']->id, (int) $winner->playing_table_id);
        $this->assertNull($waiting->playing_table_id, 'El segundo espera.');
        $this->assertNotNull($waiting->table_queued_at, 'El segundo entró a la cola.');
        $this->assertTrue($waiting->table_queued_at->greaterThanOrEqualTo($winner->table_queued_at));
        $this->assertSingleAssignment($outcome, $winner, $state['table']);
        $this->assertTableAllocationInvariants($tournamentId, $results);
    }

    /**
     * @return array{tournament: Tournament, competition: Competition, g1: Group, g2: Group, table: PlayingTable, p1: Player, p2: Player}
     */
    private function twoGroupsPendingCheckIn(): array
    {
        $fixtures = $this->fixtures();
        $tournament = $fixtures->tournament();
        $competition = $fixtures->singlesCompetition($tournament);
        $players = $fixtures->players(6);

        $g1 = $fixtures->singlesGroup($competition, array_slice($players, 0, 3), 'Grupo 1');
        $g2 = $fixtures->singlesGroup($competition, array_slice($players, 3, 3), 'Grupo 2');
        [$table] = $fixtures->tables($tournament, 1);
        $fixtures->checkInAllExcept($competition, [$players[0], $players[3]]);

        foreach ([$g1, $g2] as $group) {
            $fresh = $group->fresh();
            $this->assertNull($fresh->playing_table_id, 'Estado inicial: sin mesa.');
            $this->assertNull($fresh->table_queued_at, 'Estado inicial: fuera de la cola (acreditación pendiente).');
        }

        return [
            'tournament' => $tournament,
            'competition' => $competition,
            'g1' => $g1,
            'g2' => $g2,
            'table' => $table,
            'p1' => $players[0],
            'p2' => $players[3],
        ];
    }

    /**
     * @param  array<string, mixed>  $state
     * @param  list<Barrier>  $barriers
     */
    private function checkInActor(string $name, array $state, string $player, array $barriers = []): ActorProcess
    {
        return $this->concurrency()->actor($name, 'check-in', [
            'competition_id' => (int) $state['competition']->id,
            'member_id' => (int) $this->fixtures()->member($state['competition'], $state[$player])->id,
        ], $barriers);
    }

    /**
     * @param  array<string, mixed>  $state
     */
    private function assertAllMembersCheckedIn(array $state): void
    {
        $pending = $this->connection()->table('competition_entry_members')
            ->where('competition_id', $state['competition']->id)
            ->whereNull('checked_in_at')
            ->count();

        $this->assertSame(0, $pending, 'No se pierde ninguna acreditación.');
    }

    private function assertSingleAssignment(ScenarioOutcome $outcome, Group $winner, PlayingTable $table): void
    {
        $this->assertSame(
            [sprintf('assigned:%d→%d', $winner->id, $table->id)],
            $outcome->audit->sequence(),
            'Una única asignación auditada.',
        );
        $this->assertSame(1, $outcome->audit->of('group.playing_table_assigned')[0]['summary']['queue_position']);
        $this->assertSame('automatic', $outcome->audit->of('group.playing_table_assigned')[0]['summary']['trigger']);
    }
}
