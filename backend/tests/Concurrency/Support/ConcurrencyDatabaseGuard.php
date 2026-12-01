<?php

namespace Tests\Concurrency\Support;

use Illuminate\Database\Connection;
use Illuminate\Foundation\Application;
use RuntimeException;

/**
 * Salvaguarda obligatoria de la suite de concurrencia (TABLES-3, etapa 8B).
 *
 * Se ejecuta antes de cualquier migración, truncado o limpieza, tanto en los
 * tests como en los scripts de tests/Concurrency/bin, y antes de usar cada
 * conexión auxiliar (control de barreras, bloqueadores, actores). Rechaza
 * cualquier conexión que no sea, de forma comprobada, la base local
 * tdm_concurrency con su usuario dedicado:
 *
 *  1. Configuración: entorno testing, conexión por defecto mysql, y la
 *     conexión verificada con driver mysql, host local, base y usuario exactos.
 *  2. Servidor: MariaDB, DATABASE() y CURRENT_USER() efectivos, y que el
 *     usuario no vea ninguna otra base (descarta credenciales de la demo o
 *     con privilegios amplios).
 */
final class ConcurrencyDatabaseGuard
{
    public const CONNECTION = 'mysql';

    public const USERNAME = 'tdm_concurrency';

    /** Hosts aceptados: el servicio de docker compose o el puerto publicado localmente. */
    public const ALLOWED_HOSTS = ['db', '127.0.0.1', 'localhost'];

    /** Bases que el usuario dedicado puede ver. */
    private const VISIBLE_SCHEMAS = ['information_schema', ConcurrencyEnvironment::DATABASE];

    /**
     * @param  string  $connection  Conexión a verificar: la principal (`mysql`) o una auxiliar.
     */
    public static function ensureSafe(Application $app, string $connection = self::CONNECTION): void
    {
        self::ensureConfiguration($app, $connection);
        self::ensureServer($app['db']->connection($connection));
    }

    private static function ensureConfiguration(Application $app, string $connectionName): void
    {
        $environment = (string) $app->environment();

        if ($environment !== 'testing') {
            self::fail("APP_ENV debe ser 'testing' y es '{$environment}'.");
        }

        $config = $app['config'];
        $default = (string) $config->get('database.default');

        if ($default !== self::CONNECTION) {
            self::fail("La conexión por defecto debe ser '".self::CONNECTION."' y es '{$default}'.");
        }

        $connection = $config->get('database.connections.'.$connectionName);

        if (! is_array($connection)) {
            self::fail("La conexión '{$connectionName}' no está configurada.");
        }

        $expected = [
            'driver' => 'mysql',
            'database' => ConcurrencyEnvironment::DATABASE,
            'username' => self::USERNAME,
        ];

        foreach ($expected as $key => $value) {
            $actual = (string) ($connection[$key] ?? '');

            if ($actual !== $value) {
                self::fail("La configuración '{$key}' de '{$connectionName}' debe ser '{$value}' y es '{$actual}'.");
            }
        }

        if (($connection['url'] ?? null) !== null && $connection['url'] !== '') {
            self::fail('DB_URL debe estar vacía: podría redirigir la conexión a otra base.');
        }

        $host = (string) ($connection['host'] ?? '');

        if (! in_array($host, self::ALLOWED_HOSTS, true)) {
            self::fail("El host '{$host}' no es un host local permitido (".implode(', ', self::ALLOWED_HOSTS).').');
        }
    }

    private static function ensureServer(Connection $connection): void
    {
        $server = $connection->selectOne(
            'SELECT VERSION() AS version, DATABASE() AS current_database, CURRENT_USER() AS current_user_name',
        );

        if (! str_contains(strtolower((string) $server->version), 'mariadb')) {
            self::fail("El servidor debe ser MariaDB y es '{$server->version}'.");
        }

        if ($server->current_database !== ConcurrencyEnvironment::DATABASE) {
            self::fail("La base efectiva debe ser '".ConcurrencyEnvironment::DATABASE."' y es '{$server->current_database}'.");
        }

        $user = (string) $server->current_user_name;

        if (! str_starts_with($user, self::USERNAME.'@')) {
            self::fail("El usuario efectivo debe ser '".self::USERNAME."' y es '{$user}'.");
        }

        $schemas = array_map(
            static fn (object $row): string => (string) $row->Database,
            $connection->select('SHOW DATABASES'),
        );
        $unexpected = array_values(array_diff($schemas, self::VISIBLE_SCHEMAS));

        if ($unexpected !== []) {
            self::fail('El usuario ve otras bases ('.implode(', ', $unexpected).'): sus privilegios no están limitados a '.ConcurrencyEnvironment::DATABASE.'.');
        }
    }

    private static function fail(string $reason): never
    {
        throw new RuntimeException('Salvaguarda de concurrencia: '.$reason.' Operación cancelada.');
    }
}
