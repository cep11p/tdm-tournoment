<?php

namespace Tests\E2e\Support;

use Closure;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Foundation\Application;
use RuntimeException;

/**
 * Prepara el entorno E2E y arranca Laravel contra tdm_e2e, con caché de
 * configuración y archivos temporales fuera del árbol de desarrollo.
 */
final class E2eEnvironment
{
    public const DATABASE = 'tdm_e2e';

    public const USERNAME = 'tdm_e2e';

    /** Archivo en el contenedor app-e2e. No está en el volumen compartido con desarrollo. */
    public const MARKER = '/run/tdm-e2e';

    public const KEYCLOAK_ISSUER = 'http://localhost:8180/realms/tdm-e2e';

    public const KEYCLOAK_OIDC_BASE_URL = 'http://keycloak:8080/realms/tdm-e2e';

    public const KEYCLOAK_API_AUDIENCE = 'tdm-api';

    public const KEYCLOAK_FRONTEND_CLIENT_ID = 'tdm-frontend';

    public const FRONTEND_URL = 'http://localhost:5174';

    public const CORS_ALLOWED_ORIGINS = 'http://localhost:5174,http://127.0.0.1:5174';

    /** Nombre relativo a backend/. No debe existir: así Laravel no lee backend/.env. */
    public const ISOLATED_ENVIRONMENT_FILE = 'tests/E2e/.env.isolated';

    /**
     * Aplica las variables de tests/E2e/environment.php a getenv, $_ENV y
     * $_SERVER. Debe ejecutarse antes de crear la aplicación.
     */
    public static function apply(): void
    {
        self::prepareRuntime();

        /** @var array<string, string> $variables */
        $variables = require dirname(__DIR__).'/environment.php';

        foreach ($variables as $name => $value) {
            putenv("{$name}={$value}");
            $_ENV[$name] = $value;
            $_SERVER[$name] = $value;
        }
    }

    public static function isActive(): bool
    {
        return getenv('E2E_STACK') === 'true';
    }

    /**
     * Contrato que app-e2e ya tiene que traer en el proceso.
     * null exige un valor no vacío y no fija el contenido.
     *
     * @return array<string, string|null>
     */
    public static function processContract(): array
    {
        return [
            'E2E_STACK' => 'true',
            'APP_ENV' => 'local',
            'APP_KEY' => null,
            'DB_CONNECTION' => 'mysql',
            'DB_PORT' => null,
            'DB_DATABASE' => self::DATABASE,
            'DB_USERNAME' => self::USERNAME,
            'DB_PASSWORD' => null,
            'TABLE_ALLOCATION_ENABLED' => 'false',
            'CACHE_STORE' => 'database',
            'SESSION_DRIVER' => 'database',
            'QUEUE_CONNECTION' => 'sync',
            'KEYCLOAK_ISSUER' => self::KEYCLOAK_ISSUER,
            'KEYCLOAK_OIDC_BASE_URL' => self::KEYCLOAK_OIDC_BASE_URL,
            'KEYCLOAK_API_AUDIENCE' => self::KEYCLOAK_API_AUDIENCE,
            'KEYCLOAK_FRONTEND_CLIENT_ID' => self::KEYCLOAK_FRONTEND_CLIENT_ID,
            'FRONTEND_URL' => self::FRONTEND_URL,
            'CORS_ALLOWED_ORIGINS' => self::CORS_ALLOWED_ORIGINS,
            'LARAVEL_STORAGE_PATH' => self::storagePath(),
        ];
    }

    /**
     * Aísla rutas y vuelve a aplicar el entorno. Laravel no llega a leer
     * backend/.env: el archivo de entorno queda apuntando a uno que no existe.
     */
    public static function isolate(Application $app): void
    {
        self::apply();
        self::refuseCachedConfiguration();
        self::refuseIsolatedEnvironmentFile($app);
        $app->loadEnvironmentFrom(self::ISOLATED_ENVIRONMENT_FILE);
        $app->useBootstrapPath(self::bootstrapPath());
        $app->useStoragePath(self::storagePath());
    }

    /**
     * Aplica el entorno, aísla las rutas, arranca la aplicación de consola y
     * ejecuta la salvaguarda. Lanza una excepción si la conexión efectiva no
     * es la esperada o si hay una caché de configuración.
     *
     * @param  (Closure(Application): void)|null  $configure  Ajustes previos a la
     *                                                        primera comprobación
     *                                                        (la salvaguarda los vuelve a validar).
     */
    public static function bootGuardedApplication(?Closure $configure = null): Application
    {
        self::apply();
        self::refuseCachedConfiguration();

        /** @var Application $app */
        $app = require dirname(__DIR__, 3).'/bootstrap/app.php';
        self::isolate($app);
        $app->make(Kernel::class)->bootstrap();

        if ($configure !== null) {
            $configure($app);
        }

        E2eDatabaseGuard::ensureSafe($app);

        return $app;
    }

    public static function runtimePath(): string
    {
        return dirname(__DIR__).'/.runtime';
    }

    public static function storagePath(): string
    {
        return self::runtimePath().'/storage';
    }

    public static function bootstrapPath(): string
    {
        return self::runtimePath().'/bootstrap';
    }

    public static function prepareRuntime(): void
    {
        $directories = [
            self::bootstrapPath().'/cache',
            self::storagePath().'/app',
            self::storagePath().'/logs',
            self::storagePath().'/framework/cache/data',
            self::storagePath().'/framework/sessions',
            self::storagePath().'/framework/views',
        ];

        foreach ($directories as $directory) {
            if (! is_dir($directory) && ! mkdir($directory, 0775, true) && ! is_dir($directory)) {
                throw new RuntimeException("No se pudo crear el directorio temporal de E2E: {$directory}");
            }
        }
    }

    /**
     * La caché de configuración se resuelve antes de leer la base. Si el
     * archivo existe, Laravel lo cargaría y podría ignorar este entorno.
     */
    public static function refuseCachedConfiguration(): void
    {
        $cache = self::bootstrapPath().'/cache/config.php';

        if (is_file($cache)) {
            throw new RuntimeException(
                'Salvaguarda de E2E: hay una caché de configuración en tests/E2e/.runtime. '
                .'No se cargó ni se migró. Borrala y reintentá. Operación cancelada.',
            );
        }
    }

    private static function refuseIsolatedEnvironmentFile(Application $app): void
    {
        $path = $app->environmentPath().'/'.self::ISOLATED_ENVIRONMENT_FILE;

        if (is_file($path)) {
            throw new RuntimeException(
                'Salvaguarda de E2E: existe tests/E2e/.env.isolated. Ese archivo no se usa; '
                .'borralo para que el proceso no cargue variables propias. Operación cancelada.',
            );
        }
    }
}
