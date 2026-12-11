<?php

/*
 * Toma el lock de ejecución E2E y lo sostiene los segundos indicados.
 * Lo usa E2eIsolationTest para comprobar que un reset concurrente se niega
 * antes de migrar. No es un comando de operación.
 *
 * Uso (desde backend/, dentro del contenedor app):
 *   php tests/E2e/bin/hold-lock.php 30
 */

use Tests\E2e\Support\E2eEnvironment;
use Tests\E2e\Support\E2eRunLock;

require dirname(__DIR__, 3).'/vendor/autoload.php';

try {
    $app = E2eEnvironment::bootGuardedApplication();
    $lock = E2eRunLock::acquire($app);
} catch (Throwable $exception) {
    fwrite(STDERR, $exception->getMessage().PHP_EOL);
    exit(1);
}

fwrite(STDOUT, "acquired\n");
fflush(STDOUT);

$seconds = max(1, (int) ($argv[1] ?? 30));
sleep($seconds);
$lock->release();

exit(0);
