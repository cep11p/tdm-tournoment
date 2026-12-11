<?php

namespace Tests\E2e\Support;

use Dotenv\Dotenv;
use Illuminate\Database\Connection;
use Illuminate\Foundation\Application;
use RuntimeException;

/**
 * Salvaguarda del reset E2E.
 *
 * Se ejecuta antes de migrar o sembrar. Rechaza cualquier conexión que no
 * sea, de forma comprobada, la base local tdm_e2e con su usuario dedicado,
 * y un proceso cuyas rutas temporales o cuya APP_KEY sigan las del entorno
 * de desarrollo:
 *
 *  1. Configuración: APP_ENV local, conexión mysql, driver mysql, host local,
 *     base y usuario exactos, DB_URL vacía, APP_KEY propia, caché y archivos
 *     temporales bajo tests/E2e/.runtime.
 *  2. Servidor: MariaDB, DATABASE() y CURRENT_USER() efectivos, y que el
 *     usuario no vea ninguna otra base.
 */
final class E2eDatabaseGuard
{
    public const CONNECTION = 'mysql';

    /** Hosts aceptados: el servicio de docker compose o el puerto publicado localmente. */
    public const ALLOWED_HOSTS = ['db', '127.0.0.1', 'localhost'];

    /** Bases que el usuario dedicado puede ver. */
    private const VISIBLE_SCHEMAS = ['information_schema', E2eEnvironment::DATABASE];

    /**
     * @param  string  $connection  Conexión a verificar: la principal (`mysql`) o la del lock.
     */
    public static function ensureSafe(Application $app, string $connection = self::CONNECTION): void
    {
        self::ensureConfiguration($app, $connection);
        self::ensureServer($app['db']->connection($connection));
    }

    /**
     * Identidad efectiva, sin contraseñas ni APP_KEY. Solo después de ensureSafe.
     *
     * @return list<string>
     */
    public static function identityLines(Application $app): array
    {
        $connection = $app['db']->connection(self::CONNECTION);
        $server = $connection->selectOne(
            'SELECT DATABASE() AS current_database, CURRENT_USER() AS current_user_name',
        );
        $schemas = self::visibleSchemas($connection);
        sort($schemas);

        return [
            'Identidad E2E: ok',
            'Base efectiva: '.(string) $server->current_database,
            'Usuario efectivo: '.(string) $server->current_user_name,
            'Host configurado: '.(string) $app['config']->get('database.connections.mysql.host'),
            'Esquemas visibles: '.implode(', ', $schemas),
            'APP_ENV: '.(string) $app->environment(),
            'APP_KEY: propia de E2E',
            'Caché: '.(string) $app['config']->get('cache.default'),
            'Sesión: '.(string) $app['config']->get('session.driver'),
            'Cola: '.(string) $app['config']->get('queue.default'),
            'Motor de mesas: '.($app['config']->get('tdm.table_allocation_enabled') ? 'activado' : 'desactivado'),
            'Issuer: '.(string) $app['config']->get('keycloak.issuer'),
            'Caché de configuración: '.$app->getCachedConfigPath().' (no cargada)',
            'Storage: '.$app->storagePath(),
        ];
    }

    private static function ensureConfiguration(Application $app, string $connectionName): void
    {
        $environment = (string) $app->environment();

        if ($environment !== 'local') {
            self::fail("APP_ENV debe ser 'local' y es '{$environment}'.");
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
            'database' => E2eEnvironment::DATABASE,
            'username' => E2eEnvironment::USERNAME,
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

        self::ensureRuntime($app);
        self::ensureAppKey($app);
        self::ensureDrivers($app);
        self::ensureKeycloak($app);
    }

    private static function ensureKeycloak(Application $app): void
    {
        $expected = [
            'keycloak.issuer' => E2eEnvironment::KEYCLOAK_ISSUER,
            'keycloak.oidc_base_url' => E2eEnvironment::KEYCLOAK_OIDC_BASE_URL,
            'keycloak.api_audience' => E2eEnvironment::KEYCLOAK_API_AUDIENCE,
            'keycloak.frontend_client_id' => E2eEnvironment::KEYCLOAK_FRONTEND_CLIENT_ID,
        ];

        foreach ($expected as $key => $value) {
            $actual = rtrim(trim((string) $app['config']->get($key)), '/');

            if ($actual !== $value) {
                self::fail("La configuración '{$key}' debe ser la del realm tdm-e2e.");
            }
        }
    }

    private static function ensureRuntime(Application $app): void
    {
        $runtime = E2eEnvironment::runtimePath();
        $paths = [
            'bootstrap' => $app->bootstrapPath(),
            'storage' => $app->storagePath(),
            'la caché de configuración' => $app->getCachedConfigPath(),
            'la caché de paquetes' => $app->getCachedPackagesPath(),
            'la caché de servicios' => $app->getCachedServicesPath(),
            'la caché de rutas' => $app->getCachedRoutesPath(),
            'la caché de eventos' => $app->getCachedEventsPath(),
            'las vistas compiladas' => (string) $app['config']->get('view.compiled'),
            'los archivos de sesión' => (string) $app['config']->get('session.files'),
            'la caché de archivos' => (string) $app['config']->get('cache.stores.file.path'),
        ];

        foreach ($paths as $label => $path) {
            if (! self::isInsideRuntime($path, $runtime)) {
                self::fail("La ruta de {$label} ('{$path}') queda fuera de tests/E2e/.runtime.");
            }
        }

        $developmentBootstrap = dirname($runtime, 3).'/bootstrap';

        if (str_starts_with(self::normalize($app->getCachedConfigPath()), self::normalize($developmentBootstrap).'/')) {
            self::fail('La caché de configuración apunta al bootstrap de desarrollo.');
        }

        if ($app->configurationIsCached()) {
            self::fail('Hay una caché de configuración E2E cargada. Borrala (tests/E2e/.runtime) y reintentá.');
        }
    }

    private static function ensureAppKey(Application $app): void
    {
        $key = (string) $app['config']->get('app.key');

        if (! str_starts_with($key, 'base64:')) {
            self::fail('APP_KEY de E2E no está definida.');
        }

        $decoded = base64_decode(substr($key, 7), true);

        if ($decoded === false || strlen($decoded) !== 32) {
            self::fail('APP_KEY de E2E debe decodificar a 32 bytes.');
        }

        $developmentFile = dirname(__DIR__, 3).'/.env';

        if (! is_file($developmentFile)) {
            return;
        }

        $development = Dotenv::parse((string) file_get_contents($developmentFile));
        $developmentKey = $development['APP_KEY'] ?? null;

        if (is_string($developmentKey) && $developmentKey !== '' && $developmentKey === $key) {
            self::fail('APP_KEY de E2E coincide con la de backend/.env.');
        }
    }

    private static function ensureDrivers(Application $app): void
    {
        $config = $app['config'];
        $expected = [
            'cache.default' => 'database',
            'session.driver' => 'database',
            'queue.default' => 'sync',
        ];

        foreach ($expected as $key => $value) {
            $actual = (string) $config->get($key);

            if ($actual !== $value) {
                self::fail("La configuración '{$key}' debe ser '{$value}' y es '{$actual}'.");
            }
        }

        if ($config->get('tdm.table_allocation_enabled') !== false) {
            self::fail('TABLE_ALLOCATION_ENABLED debe estar desactivado en el reset E2E.');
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

        if ($server->current_database !== E2eEnvironment::DATABASE) {
            self::fail("La base efectiva debe ser '".E2eEnvironment::DATABASE."' y es '{$server->current_database}'.");
        }

        $user = (string) $server->current_user_name;

        if (! str_starts_with($user, E2eEnvironment::USERNAME.'@')) {
            self::fail("El usuario efectivo debe ser '".E2eEnvironment::USERNAME."' y es '{$user}'.");
        }

        $unexpected = array_values(array_diff(self::visibleSchemas($connection), self::VISIBLE_SCHEMAS));

        if ($unexpected !== []) {
            self::fail(
                'El usuario ve otras bases ('.implode(', ', $unexpected).'): sus privilegios no están limitados a '
                .E2eEnvironment::DATABASE.'.',
            );
        }
    }

    /**
     * @return list<string>
     */
    private static function visibleSchemas(Connection $connection): array
    {
        return array_map(
            static fn (object $row): string => (string) $row->Database,
            $connection->select('SHOW DATABASES'),
        );
    }

    private static function isInsideRuntime(string $path, string $runtime): bool
    {
        $path = self::normalize($path);
        $runtime = self::normalize($runtime);

        return $path === $runtime || str_starts_with($path, $runtime.'/');
    }

    private static function normalize(string $path): string
    {
        return rtrim(str_replace('\\', '/', $path), '/');
    }

    private static function fail(string $reason): never
    {
        throw new RuntimeException('Salvaguarda de E2E: '.$reason.' Operación cancelada.');
    }
}
