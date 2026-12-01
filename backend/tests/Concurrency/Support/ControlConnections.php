<?php

namespace Tests\Concurrency\Support;

use Illuminate\Database\Connection;
use Illuminate\Foundation\Application;
use Throwable;

/**
 * Conexiones auxiliares de la suite de concurrencia: control de barreras,
 * bloqueadores y diagnóstico. Son copias de la configuración de `mysql` con
 * otro nombre (otra sesión de MariaDB, sin hooks del harness) y cada una pasa
 * por la salvaguarda antes de usarse.
 *
 * Las sentencias de control que deban ejecutarse en la conexión principal
 * de un actor llevan MARKER para que BarrierHook no las intercepte.
 */
final class ControlConnections
{
    public const PREFIX = 'concurrency_control_';

    public const MARKER = '/* concurrency-control */';

    /**
     * Abre (o reutiliza) la conexión auxiliar `concurrency_control_<name>`,
     * verificada por la salvaguarda.
     */
    public static function open(Application $app, string $name): Connection
    {
        $connectionName = self::PREFIX.$name;
        $config = $app['config'];

        if (! is_array($config->get('database.connections.'.$connectionName))) {
            $base = $config->get('database.connections.'.ConcurrencyDatabaseGuard::CONNECTION);
            $config->set('database.connections.'.$connectionName, $base);
        }

        ConcurrencyDatabaseGuard::ensureSafe($app, $connectionName);

        return $app['db']->connection($connectionName);
    }

    /**
     * Cierra todas las conexiones auxiliares abiertas: revierte transacciones
     * pendientes, libera los locks con nombre y desconecta.
     *
     * @return list<string> Problemas encontrados durante la limpieza.
     */
    public static function closeAll(Application $app): array
    {
        $problems = [];

        foreach (array_keys($app['db']->getConnections()) as $connectionName) {
            if (! str_starts_with((string) $connectionName, self::PREFIX)) {
                continue;
            }

            $connection = $app['db']->connection($connectionName);

            try {
                while ($connection->transactionLevel() > 0) {
                    $connection->rollBack();
                }

                $connection->selectOne('SELECT RELEASE_ALL_LOCKS() AS released '.self::MARKER);
            } catch (Throwable $exception) {
                $problems[] = "{$connectionName}: ".$exception->getMessage();
            } finally {
                $app['db']->purge($connectionName);
            }
        }

        return $problems;
    }

    /**
     * Id de la sesión de MariaDB de la conexión.
     */
    public static function connectionId(Connection $connection): int
    {
        return (int) $connection->selectOne('SELECT CONNECTION_ID() AS id '.self::MARKER)->id;
    }
}
