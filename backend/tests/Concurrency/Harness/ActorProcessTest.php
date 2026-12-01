<?php

namespace Tests\Concurrency\Harness;

use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\Test;
use RuntimeException;
use Symfony\Component\Process\Process;
use Tests\Concurrency\ConcurrencyTestCase;
use Tests\Concurrency\Harness\Concerns\UsesScratchRows;
use Tests\Concurrency\Support\ControlConnections;
use Tests\Concurrency\Support\Exceptions\WaitTimeoutException;

/**
 * Prueba del harness (8C.1), no de TABLES-3: procesos actores
 * independientes, transacciones reales, timeout de locks por sesión,
 * informe de errores, timeout de proceso y salvaguarda en cada conexión.
 */
#[Group('harness')]
final class ActorProcessTest extends ConcurrencyTestCase
{
    use UsesScratchRows;

    #[Test]
    public function actors_run_in_independent_processes_with_their_own_connections(): void
    {
        $sql = [['sql' => 'SELECT CONNECTION_ID() AS id, DATABASE() AS db, CURRENT_USER() AS user_name']];
        $first = $this->sqlActor('first', $sql);
        $second = $this->sqlActor('second', $sql);

        $results = $this->concurrency()->waitAll();
        $orchestratorId = ControlConnections::connectionId($this->connection());

        $this->assertTrue($results['first']->ok(), $results['first']->describe());
        $this->assertTrue($results['second']->ok(), $results['second']->describe());
        $this->assertNotSame($first->pid(), $second->pid());
        $this->assertNotContains(getmypid(), [$first->pid(), $second->pid()]);

        $rows = [$results['first']->result['results'][0][0], $results['second']->result['results'][0][0]];
        $this->assertCount(3, array_unique([$orchestratorId, (int) $rows[0]['id'], (int) $rows[1]['id']]));

        foreach ($rows as $row) {
            $this->assertSame('tdm_concurrency', $row['db']);
            $this->assertStringStartsWith('tdm_concurrency@', $row['user_name']);
        }
    }

    #[Test]
    public function actor_sessions_use_a_15_second_lock_wait_timeout_without_changing_the_global_value(): void
    {
        $this->sqlActor('session', [['sql' => 'SELECT @@SESSION.innodb_lock_wait_timeout AS value']]);
        $result = $this->concurrency()->waitAll()['session'];

        $this->assertTrue($result->ok(), $result->describe());
        $this->assertSame(15, $result->lockWaitTimeout);
        $this->assertSame(15, (int) $result->result['results'][0][0]['value']);

        $global = $this->connection()->selectOne(
            'SELECT @@GLOBAL.innodb_lock_wait_timeout AS global_value, @@SESSION.innodb_lock_wait_timeout AS session_value',
        );
        $this->assertSame(50, (int) $global->global_value);
        $this->assertSame(50, (int) $global->session_value);
    }

    #[Test]
    public function actor_commits_real_transactions_visible_to_other_processes(): void
    {
        $key = $this->scratchKey('commit');

        $this->sqlActor('writer', [[
            'sql' => 'INSERT INTO cache (`key`, value, expiration) VALUES (?, ?, 0)',
            'bindings' => [$key, 'actor'],
            'mode' => 'statement',
        ]]);
        $result = $this->concurrency()->waitAll()['writer'];

        $this->assertTrue($result->ok(), $result->describe());
        $this->assertSame('actor', $this->scratchValue($key));
    }

    #[Test]
    public function actor_reports_task_errors_with_sqlstate_and_driver_code(): void
    {
        $this->sqlActor('broken', [['sql' => 'SELECT * FROM tabla_inexistente']]);
        $result = $this->concurrency()->waitAll()['broken'];

        $this->assertSame('error', $result->status);
        $this->assertSame(0, $result->exitCode);
        $this->assertSame('42S02', $result->error['sql_state']);
        $this->assertSame(1146, $result->driverCode());
        $this->assertFalse($result->isConcurrencyError());
    }

    #[Test]
    public function process_timeout_stops_the_actor_and_leaves_no_orphan_process(): void
    {
        $barrier = $this->concurrency()->barrier('never-released', pattern: '/SELECT 1/', actorTimeout: 30.0);
        $actor = $this->sqlActor('stuck', [['sql' => 'SELECT 1 AS one']], [$barrier], ['process_timeout' => 2.0]);
        $barrier->waitUntilArrived();

        try {
            $actor->wait(10.0);
            $this->fail('Se esperaba el timeout del proceso actor.');
        } catch (WaitTimeoutException $exception) {
            $this->assertStringContainsString('exceeded the timeout', $exception->getMessage());
        }

        $this->assertFalse($actor->isRunning());
        $this->assertFalse($actor->osProcessExists());
        $this->assertSame('killed', $actor->result()?->status);
        $this->assertFalse($barrier->hasArrived(), 'La sesión del actor detenido debe liberar sus locks con nombre.');
    }

    #[Test]
    public function guard_rejects_an_auxiliary_connection_configured_for_another_database(): void
    {
        $this->app['config']->set('database.connections.'.ControlConnections::PREFIX.'foreign', [
            ...$this->app['config']->get('database.connections.mysql'),
            'database' => 'tdm',
        ]);

        $this->expectException(RuntimeException::class);
        $this->expectExceptionMessage("La configuración 'database' de 'concurrency_control_foreign' debe ser 'tdm_concurrency' y es 'tdm'.");

        ControlConnections::open($this->app, 'foreign');
    }

    #[Test]
    public function actor_process_fails_closed_when_its_environment_targets_the_demo_credentials(): void
    {
        $spec = base64_encode(json_encode([
            'run_id' => $this->concurrency()->id,
            'actor' => 'demo-credentials',
            'task' => 'sql',
            'arguments' => ['statements' => [['sql' => 'SELECT 1']]],
        ], JSON_THROW_ON_ERROR));

        $process = new Process(
            [PHP_BINARY, base_path('tests/Concurrency/bin/actor.php'), $spec],
            base_path(),
            ['CONCURRENCY_DB_USERNAME' => 'tdm'],
            null,
            30,
        );
        $process->run();

        $this->assertSame(1, $process->getExitCode());
        $this->assertStringContainsString('Salvaguarda de concurrencia', $process->getErrorOutput());
        $this->assertStringContainsString('"status":"harness_error"', $process->getOutput());
    }
}
