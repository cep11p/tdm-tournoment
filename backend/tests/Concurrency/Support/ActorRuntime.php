<?php

namespace Tests\Concurrency\Support;

use Illuminate\Database\Connection;
use Illuminate\Foundation\Application;
use Illuminate\Log\Events\MessageLogged;
use PDO;
use Tests\Concurrency\Actors\ActorContext;
use Tests\Concurrency\Actors\ActorTasks;
use Throwable;

/**
 * Ejecución de un actor (bin/actor.php) en su propio proceso PHP:
 *
 *  1. Arranca Laravel contra tdm_concurrency con la salvaguarda, con
 *     innodb_lock_wait_timeout de sesión (15 s por defecto) solo en sus
 *     conexiones. La configuración global de MariaDB no cambia.
 *  2. Abre su conexión de control (verificada) y publica su identidad: los
 *     locks `id` (conexión principal) e `idc` (control) permiten al
 *     orquestador conocer sus CONNECTION_ID para diagnóstico y para terminar
 *     las sesiones si el proceso muere bloqueado.
 *  3. Instala las barreras, captura los logs y ejecuta la tarea.
 *  4. Libera sus locks, desconecta e imprime una línea con
 *     ActorResult::MARKER y el resultado en JSON.
 *
 * Código de salida: 0 si la tarea se ejecutó (aunque haya terminado con
 * error funcional), 1 si falló la infraestructura (arranque, salvaguarda,
 * especificación).
 */
final class ActorRuntime
{
    public const DEFAULT_LOCK_WAIT_TIMEOUT = 15;

    /**
     * @param  array<string, mixed>  $spec  Ver ActorProcess::start().
     */
    public static function run(array $spec): int
    {
        $start = microtime(true);
        $payload = [
            'actor' => (string) ($spec['actor'] ?? ''),
            'pid' => getmypid(),
            'status' => 'harness_error',
            'result' => null,
            'error' => null,
            'connection_id' => null,
            'lock_wait_timeout' => null,
            'barriers' => [],
            'logs' => [],
            'trace' => ['entries' => [], 'truncated' => false],
        ];
        $exitCode = 1;
        $app = null;

        try {
            $runId = (string) ($spec['run_id'] ?? '');
            $lockWaitTimeout = (int) ($spec['lock_wait_timeout'] ?? self::DEFAULT_LOCK_WAIT_TIMEOUT);

            if ($runId === '' || $payload['actor'] === '' || $lockWaitTimeout < 1) {
                throw new Exceptions\HarnessException('Especificación de actor incompleta.');
            }

            $app = ConcurrencyEnvironment::bootGuardedApplication(
                static function (Application $app) use ($lockWaitTimeout): void {
                    $key = 'database.connections.'.ConcurrencyDatabaseGuard::CONNECTION.'.options';
                    $options = (array) $app['config']->get($key, []);
                    $options[PDO::MYSQL_ATTR_INIT_COMMAND] = 'SET SESSION innodb_lock_wait_timeout = '.$lockWaitTimeout;
                    $app['config']->set($key, $options);
                },
            );

            /** @var Connection $main */
            $main = $app['db']->connection(ConcurrencyDatabaseGuard::CONNECTION);
            $control = ControlConnections::open($app, 'actor');

            // Identidad de ambas sesiones: permite al orquestador diagnosticar
            // y terminar (KILL) las sesiones si el proceso muere bloqueado.
            $main->selectOne(
                'SELECT GET_LOCK(?, 0) AS acquired '.ControlConnections::MARKER,
                [LockName::for($runId, LockName::IDENTITY, $payload['actor'])],
            );
            $control->selectOne(
                'SELECT GET_LOCK(?, 0) AS acquired '.ControlConnections::MARKER,
                [LockName::for($runId, LockName::CONTROL_IDENTITY, $payload['actor'])],
            );
            $session = $main->selectOne(
                'SELECT CONNECTION_ID() AS id, @@SESSION.innodb_lock_wait_timeout AS lock_wait_timeout '.ControlConnections::MARKER,
            );
            $payload['connection_id'] = (int) $session->id;
            $payload['lock_wait_timeout'] = (int) $session->lock_wait_timeout;

            $hooks = BarrierHook::install($app, $main, $control, $runId, array_values((array) ($spec['barriers'] ?? [])));
            // Después de las barreras: el tiempo de cada sentencia es el de su ejecución real.
            $trace = ExecutionTrace::install($app, $main);

            $app['events']->listen(MessageLogged::class, static function (MessageLogged $event) use (&$payload): void {
                $exception = $event->context['exception'] ?? null;

                $payload['logs'][] = [
                    'level' => $event->level,
                    'message' => $event->message,
                    'exception' => $exception instanceof Throwable ? ActorError::describe($exception) : null,
                    'context' => array_filter($event->context, static fn (mixed $value): bool => is_scalar($value)),
                ];
            });

            $exitCode = 0;

            try {
                $task = ActorTasks::resolve((string) ($spec['task'] ?? ''));
                $context = new ActorContext($app, $runId, $payload['actor'], $main, $control);
                $payload['result'] = $task((array) ($spec['arguments'] ?? []), $context);
                $payload['status'] = 'ok';
            } catch (Throwable $exception) {
                $payload['status'] = 'error';
                $payload['error'] = ActorError::describe($exception);
            } finally {
                $payload['barriers'] = array_values(array_filter(
                    array_map(static fn (BarrierHook $hook): ?array => $hook->hit(), $hooks),
                ));
                $payload['trace'] = $trace->toArray();
            }
        } catch (Throwable $exception) {
            $payload['status'] = 'harness_error';
            $payload['error'] = ActorError::describe($exception);
            $exitCode = 1;
            fwrite(STDERR, 'Actor: '.$exception->getMessage().PHP_EOL);
        } finally {
            if ($app !== null) {
                self::cleanup($app);
            }
        }

        $payload['duration_ms'] = (int) round((microtime(true) - $start) * 1000);

        fwrite(STDOUT, PHP_EOL.ActorResult::MARKER.json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE | JSON_PARTIAL_OUTPUT_ON_ERROR).PHP_EOL);

        return $exitCode;
    }

    /**
     * Revierte lo pendiente, libera los locks con nombre y desconecta.
     */
    private static function cleanup(Application $app): void
    {
        try {
            $main = $app['db']->connection(ConcurrencyDatabaseGuard::CONNECTION);

            while ($main->transactionLevel() > 0) {
                $main->rollBack();
            }

            $main->selectOne('SELECT RELEASE_ALL_LOCKS() AS released '.ControlConnections::MARKER);
        } catch (Throwable $exception) {
            fwrite(STDERR, 'Actor: limpieza de la conexión principal: '.$exception->getMessage().PHP_EOL);
        }

        foreach (ControlConnections::closeAll($app) as $problem) {
            fwrite(STDERR, 'Actor: limpieza: '.$problem.PHP_EOL);
        }

        $app['db']->disconnect(ConcurrencyDatabaseGuard::CONNECTION);
    }
}
