<?php

namespace Tests\Concurrency\Scenarios;

use App\Models\Competition;
use App\Models\Group;
use App\Models\PlayingTable;
use App\Models\Tournament;
use Tests\Concurrency\ConcurrencyTestCase;
use Tests\Concurrency\Support\ActorProcess;
use Tests\Concurrency\Support\ActorResult;
use Tests\Concurrency\Support\Scenario\AuditTrail;
use Tests\Concurrency\Support\Scenario\ScenarioOutcome;

/**
 * Base de los escenarios funcionales de concurrencia de TABLES-3 (8D).
 *
 * Cada repetición parte de una base vacía (truncado protegido). Las
 * repeticiones se controlan con CONCURRENCY_REPEAT (por defecto 1).
 */
abstract class ScenarioTestCase extends ConcurrencyTestCase
{
    /** Lock del torneo: primera sentencia de la transacción del reconciliador, la pausa y la reanudación. */
    protected const SQL_TOURNAMENT_LOCK = '/^select \* from `tournaments` where `tournaments`.`id` = \? limit 1 for update$/';

    /** Primera lectura consistente del reconciliador: abre su vista, ya con el lock del torneo. */
    protected const SQL_RECONCILE_VIEW = '/^select `id` from `groups` where `competition_id` in \(select/';

    /** Lock de los grupos del torneo en el reconciliador (después de abrir la vista). */
    protected const SQL_RECONCILE_GROUP_LOCK = '/^select \* from `groups` where `groups`.`id` in \(.*\) order by `id` asc for update$/';

    /** Escritura de la acreditación (autocommit). */
    protected const SQL_CHECK_IN_UPDATE = '/^update `competition_entry_members` set `checked_in_at`/';

    protected function setUp(): void
    {
        parent::setUp();

        $this->truncateAllTables();
    }

    /**
     * @return iterable<string, array{int}>
     */
    public static function repetitions(): iterable
    {
        $count = max(1, (int) (getenv('CONCURRENCY_REPEAT') ?: 1));

        for ($index = 1; $index <= $count; $index++) {
            yield "repetición {$index}" => [$index];
        }
    }

    /**
     * Torneo de singles con cuatro grupos de tres jugadores (A–D), todos
     * acreditados. La mesa 1 se crea con la Action antes de acreditar: la
     * acreditación asigna A a la mesa 1 y deja B, C y D en la cola (misma
     * marca de entrada, prioridad por id). Después se agregan las mesas 2 y 3:
     *
     *  - $paused = false: insertadas sin reconciliar (ver
     *    ConcurrencyFixtures::unreconciledTables): quedan libres con la cola
     *    esperando, para que la asignación la hagan los actores.
     *  - $paused = true: se pausa la asignación con la Action y las mesas se
     *    crean con la Action (su reconciliación no asigna por la pausa).
     *
     * @return array{tournament: Tournament, competition: Competition, groups: array<string, Group>, tables: array<int, PlayingTable>}
     */
    protected function queuedTournament(bool $paused = false): array
    {
        $fixtures = $this->fixtures();
        $tournament = $fixtures->tournament();
        $competition = $fixtures->singlesCompetition($tournament);
        $players = $fixtures->players(12);
        $groups = [];

        foreach (['A', 'B', 'C', 'D'] as $index => $letter) {
            $groups[$letter] = $fixtures->singlesGroup($competition, array_slice($players, $index * 3, 3), "Grupo {$letter}");
        }

        [$first] = $fixtures->tables($tournament, 1);
        $fixtures->checkInAll($competition);

        if ($paused) {
            $fixtures->pause($tournament);
            $others = $fixtures->tables($tournament, 2, 2);
        } else {
            $others = $fixtures->unreconciledTables($tournament, 2, 2);
        }

        $tables = [1 => $first, 2 => $others[0], 3 => $others[1]];

        $this->assertSame((int) $first->id, (int) $groups['A']->fresh()->playing_table_id, 'Estado inicial: A juega en la mesa 1.');

        foreach (['B', 'C', 'D'] as $letter) {
            $group = $groups[$letter]->fresh();
            $this->assertNull($group->playing_table_id, "Estado inicial: {$letter} sin mesa.");
            $this->assertNotNull($group->table_queued_at, "Estado inicial: {$letter} en la cola.");
        }

        return ['tournament' => $tournament, 'competition' => $competition, 'groups' => $groups, 'tables' => $tables];
    }

    protected function auditMark(): int
    {
        return AuditTrail::lastId($this->connection());
    }

    /**
     * Registra el resultado del escenario (clasificación, línea de tiempo,
     * auditoría y estado final confirmado), lo agrega al informe de fallos y
     * exige que ningún actor tenga errores no recuperados ni del harness.
     *
     * @param  array<string, ActorResult>  $results
     * @param  array<string, list<int|string>>  $expectedErrors
     */
    protected function captureOutcome(string $scenario, int $tournamentId, int $auditFromId, array $results, array $expectedErrors = []): ScenarioOutcome
    {
        $outcome = ScenarioOutcome::capture($scenario, $this->connection(), $tournamentId, $auditFromId, $results, $expectedErrors);

        $this->concurrency()->note($outcome->describe());
        $this->trace($outcome->describe());

        $this->assertSame([], $outcome->problems(), 'Errores no aceptables:'.PHP_EOL.$outcome->describe());

        return $outcome;
    }

    /**
     * Confirma con INNODB_TRX que el actor espera un lock de fila, si el
     * usuario tiene PROCESS. El resultado esperado de los escenarios no
     * depende de esta confirmación; solo la refuerza.
     */
    protected function confirmWaitingIfObservable(ActorProcess $actor, string $what): void
    {
        $diagnostics = $this->concurrency()->diagnostics();

        if (! $diagnostics->hasProcessPrivilege()) {
            $this->concurrency()->note("Espera de {$actor->name} ({$what}): no verificable sin PROCESS.");

            return;
        }

        $diagnostics->waitUntilWaitingForRowLock($this->concurrency()->actorConnectionId($actor));
        $this->concurrency()->note("Espera de {$actor->name} ({$what}): confirmada en INNODB_TRX.");
    }

    protected function tableOf(Group $group): ?int
    {
        $tableId = $group->fresh()->playing_table_id;

        return $tableId === null ? null : (int) $tableId;
    }
}
