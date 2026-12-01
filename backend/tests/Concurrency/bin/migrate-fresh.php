<?php

/*
 * Recrea el esquema de tdm_concurrency (migrate:fresh, sin seeders).
 *
 * Uso (desde backend/, dentro del contenedor app):
 *   php tests/Concurrency/bin/migrate-fresh.php
 *
 * La salvaguarda de ConcurrencyDatabaseGuard se ejecuta antes de migrar: si la
 * conexión efectiva no es tdm_concurrency con su usuario dedicado, el script
 * termina sin tocar ninguna base.
 */

use Illuminate\Contracts\Console\Kernel;
use Tests\Concurrency\Support\ConcurrencyDatabaseGuard;
use Tests\Concurrency\Support\ConcurrencyEnvironment;

require dirname(__DIR__, 3).'/vendor/autoload.php';

try {
    $app = ConcurrencyEnvironment::bootGuardedApplication();
} catch (Throwable $exception) {
    fwrite(STDERR, $exception->getMessage().PHP_EOL);
    exit(1);
}

$kernel = $app->make(Kernel::class);

// Segunda comprobación inmediatamente antes de la operación destructiva.
ConcurrencyDatabaseGuard::ensureSafe($app);

$status = $kernel->call('migrate:fresh', [
    '--database' => ConcurrencyDatabaseGuard::CONNECTION,
    '--force' => true,
]);

fwrite(STDOUT, $kernel->output());

exit($status);
