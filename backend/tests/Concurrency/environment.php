<?php

/*
 * Entorno de la suite de concurrencia (TABLES-3).
 *
 * Única fuente de las variables de entorno que usan la suite PHPUnit
 * (tests/Concurrency/bootstrap.php), el script de migración
 * (tests/Concurrency/bin/migrate-fresh.php) y los procesos PHP hijos. Se
 * aplica antes de arrancar Laravel y tiene prioridad sobre backend/.env: el
 * repositorio de entorno de Laravel es inmutable y no pisa variables ya
 * definidas.
 *
 * Las credenciales no se guardan en el repositorio. Cada CONCURRENCY_DB_* se
 * toma, en este orden, del entorno del proceso o del archivo local
 * tests/Concurrency/.env.concurrency (excluido de Git; ver
 * .env.concurrency.example). CONCURRENCY_DB_PASSWORD es obligatoria. La base
 * es siempre tdm_concurrency y no se puede cambiar.
 *
 * Ver tests/Concurrency/README.md.
 */

use Dotenv\Dotenv;

return (static function (): array {
    $localFile = __DIR__.'/.env.concurrency';
    $local = is_file($localFile) ? Dotenv::parse((string) file_get_contents($localFile)) : [];

    $setting = static function (string $name, ?string $default = null) use ($local): ?string {
        $value = getenv($name);

        if (is_string($value) && $value !== '') {
            return $value;
        }

        $value = $local[$name] ?? null;

        return is_string($value) && $value !== '' ? $value : $default;
    };

    $password = $setting('CONCURRENCY_DB_PASSWORD');

    if ($password === null) {
        throw new RuntimeException(
            'Falta CONCURRENCY_DB_PASSWORD para la suite de concurrencia. Definila en el entorno '
            .'o copiá tests/Concurrency/.env.concurrency.example a tests/Concurrency/.env.concurrency '
            .'y completala (ver tests/Concurrency/README.md).',
        );
    }

    return [
        'APP_ENV' => 'testing',
        'APP_LOCALE' => 'es',
        'APP_FALLBACK_LOCALE' => 'es',
        'APP_MAINTENANCE_DRIVER' => 'file',
        'BCRYPT_ROUNDS' => '4',
        'BROADCAST_CONNECTION' => 'null',
        'CACHE_STORE' => 'array',
        'MAIL_MAILER' => 'array',
        'QUEUE_CONNECTION' => 'sync',
        'SESSION_DRIVER' => 'array',
        'PULSE_ENABLED' => 'false',
        'TELESCOPE_ENABLED' => 'false',
        'NIGHTWATCH_ENABLED' => 'false',
        // Los logs de la suite no van a storage/logs/laravel.log: los actores
        // los capturan por evento (MessageLogged) y los informan en su resultado.
        'LOG_CHANNEL' => 'null',

        'DB_CONNECTION' => 'mysql',
        'DB_URL' => '',
        'DB_HOST' => $setting('CONCURRENCY_DB_HOST', 'db'),
        'DB_PORT' => $setting('CONCURRENCY_DB_PORT', '3306'),
        'DB_DATABASE' => 'tdm_concurrency',
        'DB_USERNAME' => $setting('CONCURRENCY_DB_USERNAME', 'tdm_concurrency'),
        'DB_PASSWORD' => $password,
        'DB_SOCKET' => '',

        // TABLES-3 queda habilitado en esta suite aunque el entorno del
        // proceso, backend/.env o .env.concurrency lo apaguen. Los actores
        // arrancan por este mismo arreglo.
        'TABLE_ALLOCATION_ENABLED' => 'true',
    ];
})();
