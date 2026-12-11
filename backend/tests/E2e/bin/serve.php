<?php

/*
 * Comprueba la salvaguarda de la API E2E y termina.
 * tests/E2e/bin/entrypoint.sh lo ejecuta y, si sale 0, arranca PHP-FPM
 * con el mismo entorno. Si la identidad no es tdm_e2e, no llega a escuchar.
 */

use Tests\E2e\Support\E2eDatabaseGuard;
use Tests\E2e\Support\E2eEnvironment;

require dirname(__DIR__, 3).'/vendor/autoload.php';

try {
    $app = E2eEnvironment::bootGuardedApplication();

    foreach (E2eDatabaseGuard::identityLines($app) as $line) {
        fwrite(STDERR, $line.PHP_EOL);
    }

    $app['db']->disconnect(E2eDatabaseGuard::CONNECTION);
} catch (Throwable $exception) {
    fwrite(STDERR, $exception->getMessage().PHP_EOL);
    exit(1);
}

exit(0);
