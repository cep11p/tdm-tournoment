<?php

namespace Tests\Concurrency\Harness;

use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\Test;
use Tests\Concurrency\ConcurrencyTestCase;
use Tests\Concurrency\Harness\Concerns\UsesScratchRows;
use Tests\Concurrency\Support\BarrierHook;
use Tests\Concurrency\Support\Exceptions\BarrierTimeoutException;
use Tests\Concurrency\Support\Exceptions\WaitTimeoutException;
use Tests\Concurrency\Support\LockName;

/**
 * Prueba del harness (8C.2), no de TABLES-3: barreras deterministas con
 * GET_LOCK en conexiones de control, timeouts y limpieza ante fallos.
 */
#[Group('harness')]
final class BarrierTest extends ConcurrencyTestCase
{
    use UsesScratchRows;

    #[Test]
    public function barrier_pauses_the_actor_inside_its_transaction_until_released(): void
    {
        $key = $this->scratchKey('row');
        $this->insertScratch($key, 'original');

        $barrier = $this->concurrency()->barrier('after-update', pattern: '/after-update/');
        $actor = $this->sqlActor('writer', [
            ['sql' => 'UPDATE cache SET value = ? WHERE `key` = ?', 'bindings' => ['actor', $key], 'mode' => 'affecting'],
            ['sql' => "SELECT 'after-update' AS step"],
        ], [$barrier]);

        $barrier->waitUntilArrived();

        // Detenido: el UPDATE no está confirmado y la fila sigue bloqueada.
        $this->assertTrue($actor->isRunning());
        $this->assertSame('original', $this->scratchValue($key));
        $this->assertFalse($this->scratchRowIsUnlocked($key));

        $barrier->release();
        $result = $actor->wait();

        $this->assertTrue($result->ok(), $result->describe());
        $this->assertSame(['after-update'], $result->barriersPassed());
        $this->assertSame('actor', $this->scratchValue($key));
        $this->assertTrue($this->scratchRowIsUnlocked($key));
    }

    #[Test]
    public function committing_barrier_pauses_right_before_the_commit(): void
    {
        $key = $this->scratchKey('commit');
        $this->insertScratch($key, 'original');

        $barrier = $this->concurrency()->barrier('before-commit', on: BarrierHook::ON_COMMITTING);
        $actor = $this->sqlActor('writer', [
            ['sql' => 'UPDATE cache SET value = ? WHERE `key` = ?', 'bindings' => ['actor', $key], 'mode' => 'affecting'],
        ], [$barrier]);

        $barrier->waitUntilArrived();
        $this->assertSame('original', $this->scratchValue($key));
        $this->assertFalse($this->scratchRowIsUnlocked($key));

        $barrier->release();
        $result = $actor->wait();

        $this->assertTrue($result->ok(), $result->describe());
        $this->assertSame('committing', $result->barriers[0]['on']);
        $this->assertSame('actor', $this->scratchValue($key));
    }

    #[Test]
    public function barrier_fires_on_the_requested_occurrence_only_once(): void
    {
        $barrier = $this->concurrency()->barrier('second-step', pattern: '/step-marker/', occurrence: 2);
        $actor = $this->sqlActor('stepper', [
            ['sql' => "SELECT 'step-marker-1' AS step"],
            ['sql' => "SELECT 'step-marker-2' AS step"],
            ['sql' => "SELECT 'step-marker-3' AS step"],
        ], [$barrier]);

        $barrier->waitUntilArrived();
        $barrier->release();
        $result = $actor->wait();

        $this->assertTrue($result->ok(), $result->describe());
        $this->assertCount(1, $result->barriers);
        $this->assertStringContainsString('step-marker-2', $result->barriers[0]['detail']);
    }

    #[Test]
    public function barriers_order_two_actors_deterministically(): void
    {
        $key = $this->scratchKey('order');
        $this->insertScratch($key, 'start');

        // A actualiza y se detiene con la fila bloqueada; B queda en espera
        // del lock y solo puede aplicar su cambio después del commit de A.
        $holdA = $this->concurrency()->barrier('a-holds', pattern: '/a-holds/');
        $actorA = $this->sqlActor('a', [
            ['sql' => "UPDATE cache SET value = CONCAT(value, '>a') WHERE `key` = ?", 'bindings' => [$key], 'mode' => 'affecting'],
            ['sql' => "SELECT 'a-holds' AS step"],
        ], [$holdA]);
        $holdA->waitUntilArrived();

        $actorB = $this->sqlActor('b', [
            ['sql' => "UPDATE cache SET value = CONCAT(value, '>b') WHERE `key` = ?", 'bindings' => [$key], 'mode' => 'affecting'],
        ]);

        $diagnostics = $this->concurrency()->diagnostics();

        if ($diagnostics->hasProcessPrivilege()) {
            $diagnostics->waitUntilWaitingForRowLock($this->concurrency()->actorConnectionId($actorB));
        }

        $holdA->release();
        $results = $this->concurrency()->waitAll();

        $this->assertTrue($results['a']->ok(), $results['a']->describe());
        $this->assertTrue($results['b']->ok(), $results['b']->describe());
        $this->assertSame('start>a>b', $this->scratchValue($key));
    }

    #[Test]
    public function actor_aborts_and_rolls_back_when_the_gate_is_never_released(): void
    {
        $key = $this->scratchKey('timeout');
        $this->insertScratch($key, 'original');

        $barrier = $this->concurrency()->barrier('abandoned', pattern: '/abandoned/', actorTimeout: 1.0);
        $actor = $this->sqlActor('writer', [
            ['sql' => 'UPDATE cache SET value = ? WHERE `key` = ?', 'bindings' => ['actor', $key], 'mode' => 'affecting'],
            ['sql' => "SELECT 'abandoned' AS step"],
        ], [$barrier]);

        $result = $actor->wait();

        $this->assertSame('error', $result->status);
        $this->assertSame(BarrierTimeoutException::class, $result->errorClass());
        $this->assertFalse($result->barriers[0]['passed']);
        $this->assertSame('original', $this->scratchValue($key));
        $this->assertTrue($this->scratchRowIsUnlocked($key));
        $this->assertFalse($barrier->hasArrived());
    }

    #[Test]
    public function waiting_for_an_arrival_that_never_happens_fails_with_diagnostics(): void
    {
        $barrier = $this->concurrency()->barrier('unreachable', pattern: '/patron-que-no-aparece/');
        $actor = $this->sqlActor('plain', [['sql' => 'SELECT 1 AS one']], [$barrier]);

        try {
            $barrier->waitUntilArrived(1.0, fn (): string => $actor->describe());
            $this->fail('Se esperaba el timeout de la barrera.');
        } catch (WaitTimeoutException $exception) {
            $this->assertStringContainsString('barrera unreachable', $exception->getMessage());
            $this->assertStringContainsString('[plain]', $exception->getMessage());
        }

        $result = $actor->wait();
        $this->assertTrue($result->ok(), $result->describe());
        $this->assertSame([], $result->barriers);
    }

    #[Test]
    public function hooks_do_not_intercept_the_harness_control_queries(): void
    {
        $barrier = $this->concurrency()->barrier(
            'control-sql',
            pattern: '/GET_LOCK|RELEASE_LOCK|RELEASE_ALL_LOCKS|IS_USED_LOCK|CONNECTION_ID|innodb_lock_wait_timeout/i',
        );
        $actor = $this->sqlActor('plain', [['sql' => 'SELECT 1 AS one']], [$barrier]);

        $result = $actor->wait();

        $this->assertTrue($result->ok(), $result->describe());
        $this->assertSame([], $result->barriers);
        $this->assertFalse($barrier->hasArrived());
    }

    #[Test]
    public function killed_actor_releases_row_and_named_locks_and_leaves_no_orphan(): void
    {
        $key = $this->scratchKey('kill');
        $this->insertScratch($key, 'original');

        $barrier = $this->concurrency()->barrier('hold', pattern: '/hold-forever/', actorTimeout: 60.0);
        $actor = $this->sqlActor('victim', [
            ['sql' => 'UPDATE cache SET value = ? WHERE `key` = ?', 'bindings' => ['actor', $key], 'mode' => 'affecting'],
            ['sql' => "SELECT 'hold-forever' AS step"],
        ], [$barrier]);

        $barrier->waitUntilArrived();
        $this->assertFalse($this->scratchRowIsUnlocked($key));

        $actor->stop();

        $this->assertFalse($actor->osProcessExists());
        $this->assertSame('killed', $actor->result()?->status);
        $this->assertTrue($this->scratchRowIsUnlocked($key));
        $this->assertSame('original', $this->scratchValue($key));
        $this->assertFalse($barrier->hasArrived());

        $diagnostics = $this->concurrency()->diagnostics();
        $runId = $this->concurrency()->id;
        $this->assertNull($diagnostics->namedLockHolder(LockName::for($runId, LockName::IDENTITY, 'victim')));
        $this->assertNull($diagnostics->namedLockHolder(LockName::for($runId, LockName::CONTROL_IDENTITY, 'victim')));
    }

    #[Test]
    public function run_cleanup_stops_running_actors_and_releases_every_lock(): void
    {
        $key = $this->scratchKey('cleanup');
        $this->insertScratch($key, 'original');

        $barrier = $this->concurrency()->barrier('left-behind', pattern: '/left-behind/', actorTimeout: 60.0);
        $actor = $this->sqlActor('left', [
            ['sql' => 'UPDATE cache SET value = ? WHERE `key` = ?', 'bindings' => ['actor', $key], 'mode' => 'affecting'],
            ['sql' => "SELECT 'left-behind' AS step"],
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $gate = $barrier->gateLock();
        $problems = $this->concurrency()->cleanup();

        $this->assertSame([], $problems);
        $this->assertFalse($actor->osProcessExists());
        $this->assertTrue($this->scratchRowIsUnlocked($key));
        $this->assertNull($this->concurrency()->diagnostics()->namedLockHolder($gate));
        $this->assertSame('original', $this->scratchValue($key));
    }
}
