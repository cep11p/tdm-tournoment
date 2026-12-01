<?php

namespace Tests\Concurrency\Harness;

use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\Test;
use Tests\Concurrency\ConcurrencyTestCase;
use Tests\Concurrency\Harness\Concerns\UsesScratchRows;
use Tests\Concurrency\Support\ActorProcess;
use Tests\Concurrency\Support\Barrier;

/**
 * Prueba del harness (8C.5), no un escenario de TABLES-3: semántica real de
 * MariaDB 11.8 (REPEATABLE READ, innodb_snapshot_isolation=ON) sobre filas
 * auxiliares, reproducida de forma determinista con barreras.
 */
#[Group('harness')]
final class MariaDbSemanticsTest extends ConcurrencyTestCase
{
    use UsesScratchRows;

    private const LOCKING_READ = 'SELECT value FROM cache WHERE `key` = ? FOR UPDATE';

    private const CONSISTENT_READ = 'SELECT value FROM cache WHERE `key` = ?';

    /**
     * Lectura consistente (abre la vista) → otra sesión confirma un cambio en
     * la fila → lectura con bloqueo sobre esa fila = ER_CHECKREAD (1020).
     */
    #[Test]
    public function locking_read_after_a_concurrent_commit_fails_with_1020(): void
    {
        $key = $this->scratchKey('checkread');
        $this->insertScratch($key, 'v0');

        [$actor, $barrier] = $this->readThenLock('reader', $key, withConsistentRead: true);

        $barrier->waitUntilArrived();
        $this->commitChange($key, 'v1');
        $barrier->release();

        $result = $actor->wait();
        $this->trace($result->describe());

        $this->assertSame('error', $result->status, $result->describe());
        $this->assertSame(1020, $result->driverCode());
        $this->assertSame('HY000', $result->error['sql_state']);
        $this->assertStringContainsString('Record has changed since last read in table', $result->error['message']);
        $this->assertTrue($result->isConcurrencyError(), 'Laravel debe clasificarlo como error de concurrencia (reintentable).');
        $this->assertSame('v1', $this->scratchValue($key));
    }

    /**
     * Control: sin lectura consistente previa no hay vista abierta y la
     * lectura con bloqueo obtiene la versión confirmada más reciente.
     */
    #[Test]
    public function locking_read_without_a_prior_consistent_read_sees_the_latest_commit(): void
    {
        $key = $this->scratchKey('no-view');
        $this->insertScratch($key, 'v0');

        [$actor, $barrier] = $this->readThenLock('reader', $key, withConsistentRead: false);

        $barrier->waitUntilArrived();
        $this->commitChange($key, 'v1');
        $barrier->release();

        $result = $actor->wait();

        $this->assertTrue($result->ok(), $result->describe());
        $this->assertSame('v1', $result->result['results'][1][0]['value']);
    }

    /**
     * Control: con vista abierta pero sin cambios concurrentes no hay 1020.
     */
    #[Test]
    public function locking_read_after_a_consistent_read_without_concurrent_changes_succeeds(): void
    {
        $key = $this->scratchKey('unchanged');
        $this->insertScratch($key, 'v0');

        [$actor, $barrier] = $this->readThenLock('reader', $key, withConsistentRead: true);

        $barrier->waitUntilArrived();
        $barrier->release();

        $result = $actor->wait();

        $this->assertTrue($result->ok(), $result->describe());
        $this->assertSame('v0', $result->result['results'][2][0]['value']);
    }

    /**
     * Con varios intentos (como el reconciliador, ATTEMPTS = 3), Laravel
     * revierte y reintenta tras el 1020; el segundo intento abre una vista
     * nueva y termina bien.
     */
    #[Test]
    public function laravel_transaction_retry_recovers_from_1020(): void
    {
        $key = $this->scratchKey('retry');
        $this->insertScratch($key, 'v0');

        [$actor, $barrier] = $this->readThenLock('reader', $key, withConsistentRead: true, attempts: 2);

        $barrier->waitUntilArrived();
        $this->commitChange($key, 'v1');
        $barrier->release();

        $result = $actor->wait();
        $this->trace($result->describe().PHP_EOL.'intentos usados: '.$result->result['attempts_used']);

        $this->assertTrue($result->ok(), $result->describe());
        $this->assertSame(2, $result->result['attempts_used']);
        $this->assertSame(['before-locking-read'], $result->barriersPassed());
        $this->assertSame('v1', $result->result['results'][2][0]['value']);
    }

    /**
     * Espera de lock de fila: el actor queda bloqueado (confirmado con
     * INNODB_TRX) hasta que la sesión que tiene el lock confirma; aplica su
     * cambio sobre la versión confirmada.
     */
    #[Test]
    public function row_lock_wait_blocks_until_the_holder_commits(): void
    {
        $diagnostics = $this->concurrency()->diagnostics();

        if (! $diagnostics->hasProcessPrivilege()) {
            $this->markTestSkipped('Confirmar la espera requiere PROCESS (diagnóstico opcional).');
        }

        $key = $this->scratchKey('wait');
        $this->insertScratch($key, 'v0');

        $holder = $this->concurrency()->connection('holder');
        $holder->beginTransaction();
        $holder->update('UPDATE cache SET value = ? WHERE `key` = ?', ['holder', $key]);

        $actor = $this->sqlActor('waiter', [[
            'sql' => "UPDATE cache SET value = CONCAT(value, '+actor') WHERE `key` = ?",
            'bindings' => [$key],
            'mode' => 'affecting',
        ]]);

        $diagnostics->waitUntilWaitingForRowLock($this->concurrency()->actorConnectionId($actor));
        $this->assertTrue($actor->isRunning());

        $holder->commit();
        $result = $actor->wait();

        $this->assertTrue($result->ok(), $result->describe());
        $this->assertSame('holder+actor', $this->scratchValue($key));
    }

    /**
     * Sin liberar el lock, la espera vence según innodb_lock_wait_timeout de
     * la sesión del actor (1 s en esta prueba; 15 s por defecto) con 1205.
     */
    #[Test]
    public function row_lock_wait_times_out_with_1205_using_the_actor_session_timeout(): void
    {
        $key = $this->scratchKey('timeout');
        $this->insertScratch($key, 'v0');

        $holder = $this->concurrency()->connection('holder');
        $holder->beginTransaction();
        $holder->update('UPDATE cache SET value = ? WHERE `key` = ?', ['holder', $key]);

        try {
            $this->sqlActor('waiter', [[
                'sql' => 'UPDATE cache SET value = ? WHERE `key` = ?',
                'bindings' => ['actor', $key],
                'mode' => 'affecting',
            ]], options: ['lock_wait_timeout' => 1]);

            $result = $this->concurrency()->waitAll()['waiter'];
        } finally {
            $holder->rollBack();
        }

        $this->assertSame('error', $result->status, $result->describe());
        $this->assertSame(1, $result->lockWaitTimeout);
        $this->assertSame(1205, $result->driverCode());
        $this->assertTrue($result->isConcurrencyError());
        $this->assertSame('v0', $this->scratchValue($key));
    }

    /**
     * Deadlock determinista: A bloquea r1 y B bloquea r2 (ambos detenidos);
     * al liberarlos, A pide r2 y B pide r1. InnoDB elige una víctima (1213) y
     * la otra transacción termina bien, sin importar el orden de llegada.
     */
    #[Test]
    public function crossed_locks_produce_exactly_one_1213_deadlock_victim(): void
    {
        $first = $this->scratchKey('r1');
        $second = $this->scratchKey('r2');
        $this->insertScratch($first, 'v0');
        $this->insertScratch($second, 'v0');

        $aHolds = $this->concurrency()->barrier('a-holds-r1', pattern: '/a-wants-r2/');
        $bHolds = $this->concurrency()->barrier('b-holds-r2', pattern: '/b-wants-r1/');

        $this->sqlActor('a', [
            ['sql' => self::LOCKING_READ, 'bindings' => [$first]],
            ['sql' => "UPDATE cache SET value = 'a' WHERE `key` = ? /* a-wants-r2 */", 'bindings' => [$second], 'mode' => 'affecting'],
        ], [$aHolds]);
        $this->sqlActor('b', [
            ['sql' => self::LOCKING_READ, 'bindings' => [$second]],
            ['sql' => "UPDATE cache SET value = 'b' WHERE `key` = ? /* b-wants-r1 */", 'bindings' => [$first], 'mode' => 'affecting'],
        ], [$bHolds]);

        $aHolds->waitUntilArrived();
        $bHolds->waitUntilArrived();
        $aHolds->release();
        $bHolds->release();

        $results = $this->concurrency()->waitAll();
        $this->trace($results['a']->describe().PHP_EOL.$results['b']->describe());
        $victims = array_filter($results, static fn ($result): bool => $result->driverCode() === 1213);
        $winners = array_filter($results, static fn ($result): bool => $result->ok());

        $this->assertCount(1, $victims, $results['a']->describe().PHP_EOL.$results['b']->describe());
        $this->assertCount(1, $winners);
        $this->assertTrue(array_values($victims)[0]->isConcurrencyError());
    }

    /**
     * Actor: [lectura consistente] → barrera → lectura con bloqueo → lectura
     * consistente final (con la vista del intento).
     *
     * @return array{ActorProcess, Barrier}
     */
    private function readThenLock(string $name, string $key, bool $withConsistentRead, int $attempts = 1): array
    {
        $barrier = $this->concurrency()->barrier('before-locking-read', pattern: '/FOR UPDATE/');

        $statements = $withConsistentRead ? [['sql' => self::CONSISTENT_READ, 'bindings' => [$key]]] : [];
        $statements[] = ['sql' => self::LOCKING_READ, 'bindings' => [$key]];
        $statements[] = ['sql' => self::CONSISTENT_READ, 'bindings' => [$key]];

        $actor = $this->sqlActor($name, $statements, [$barrier], arguments: ['attempts' => $attempts]);

        return [$actor, $barrier];
    }

    /**
     * Confirma un cambio desde otra sesión (autocommit).
     */
    private function commitChange(string $key, string $value): void
    {
        $this->concurrency()->connection('writer')->update('UPDATE cache SET value = ? WHERE `key` = ?', [$value, $key]);
    }
}
