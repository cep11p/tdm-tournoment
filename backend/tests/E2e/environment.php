<?php

/*
 * Entorno del reset E2E.
 *
 * Única fuente de las variables que usan la guardia, el script de reset y
 * la identificación del proceso. Se aplica antes de arrancar Laravel y tiene
 * prioridad sobre backend/.env: el repositorio de entorno de Laravel es
 * inmutable y no pisa variables ya definidas.
 *
 * La base es siempre tdm_e2e y el usuario es siempre tdm_e2e. La contraseña
 * y APP_KEY salen del entorno del proceso o de tests/E2e/.env.e2e (excluido
 * de Git). No se reutiliza APP_KEY de backend/.env. El issuer es el realm
 * tdm-e2e; no se toma de backend/.env.
 *
 * Ver tests/E2e/README.md.
 */

use Dotenv\Dotenv;
use Tests\E2e\Support\E2eEnvironment;

return (static function (): array {
    $localFile = __DIR__.'/.env.e2e';
    $local = is_file($localFile) ? Dotenv::parse((string) file_get_contents($localFile)) : [];

    $setting = static function (string $name, ?string $default = null) use ($local): ?string {
        $value = getenv($name);

        if (is_string($value) && $value !== '') {
            return $value;
        }

        $value = $local[$name] ?? null;

        return is_string($value) && $value !== '' ? $value : $default;
    };

    $password = $setting('E2E_DB_PASSWORD');

    if ($password === null) {
        throw new RuntimeException(
            'Falta E2E_DB_PASSWORD para el entorno E2E. Definila en el entorno o copiá '
            .'tests/E2e/.env.e2e.example a tests/E2e/.env.e2e y completala (ver tests/E2e/README.md).',
        );
    }

    $appKey = $setting('E2E_APP_KEY');

    if ($appKey === null || in_array(preg_match('/^base64:[A-Za-z0-9+\/=]+$/', $appKey), [0, false], true)) {
        throw new RuntimeException(
            'Falta E2E_APP_KEY o no tiene el formato base64: de Laravel. Generala en tests/E2e/.env.e2e '
            .'(ver tests/E2e/README.md). No reutilices la clave de backend/.env.',
        );
    }

    $decodedKey = base64_decode(substr($appKey, 7), true);

    if ($decodedKey === false || strlen($decodedKey) !== 32) {
        throw new RuntimeException('E2E_APP_KEY debe decodificar a 32 bytes.');
    }

    $runtime = E2eEnvironment::runtimePath();
    $storage = E2eEnvironment::storagePath();
    $bootstrap = E2eEnvironment::bootstrapPath();

    return [
        'APP_ENV' => 'local',
        'APP_KEY' => $appKey,
        'APP_DEBUG' => 'true',
        'APP_LOCALE' => 'es',
        'APP_FALLBACK_LOCALE' => 'es',
        'APP_MAINTENANCE_DRIVER' => 'file',
        'LOG_CHANNEL' => 'stderr',
        'BROADCAST_CONNECTION' => 'null',
        'CACHE_STORE' => 'database',
        'MAIL_MAILER' => 'array',
        'QUEUE_CONNECTION' => 'sync',
        'SESSION_DRIVER' => 'database',

        'DB_CONNECTION' => 'mysql',
        'DB_URL' => '',
        'DB_HOST' => $setting('E2E_DB_HOST', 'db'),
        'DB_PORT' => $setting('E2E_DB_PORT', '3306'),
        'DB_DATABASE' => E2eEnvironment::DATABASE,
        'DB_USERNAME' => E2eEnvironment::USERNAME,
        'DB_PASSWORD' => $password,
        'DB_SOCKET' => '',

        // El reset no hereda el flag del .env de desarrollo.
        'TABLE_ALLOCATION_ENABLED' => 'false',

        'E2E_STACK' => 'true',
        'KEYCLOAK_ISSUER' => E2eEnvironment::KEYCLOAK_ISSUER,
        'KEYCLOAK_OIDC_BASE_URL' => E2eEnvironment::KEYCLOAK_OIDC_BASE_URL,
        'KEYCLOAK_API_AUDIENCE' => E2eEnvironment::KEYCLOAK_API_AUDIENCE,
        'KEYCLOAK_FRONTEND_CLIENT_ID' => E2eEnvironment::KEYCLOAK_FRONTEND_CLIENT_ID,
        // Complementa la guarda del frontend :5174. No reemplaza ese aislamiento.
        'FRONTEND_URL' => E2eEnvironment::FRONTEND_URL,
        'CORS_ALLOWED_ORIGINS' => E2eEnvironment::CORS_ALLOWED_ORIGINS,
        'LARAVEL_STORAGE_PATH' => $storage,
        'VIEW_COMPILED_PATH' => $storage.'/framework/views',
        'APP_CONFIG_CACHE' => $bootstrap.'/cache/config.php',
        'APP_PACKAGES_CACHE' => $bootstrap.'/cache/packages.php',
        'APP_SERVICES_CACHE' => $bootstrap.'/cache/services.php',
        'APP_ROUTES_CACHE' => $bootstrap.'/cache/routes-v7.php',
        'APP_EVENTS_CACHE' => $bootstrap.'/cache/events.php',

        // Estas rutas se calculan arriba; se listan para que el lector vea
        // que el proceso no escribe en bootstrap/cache ni en storage de desarrollo.
        'E2E_RUNTIME_PATH' => $runtime,
    ];
})();
