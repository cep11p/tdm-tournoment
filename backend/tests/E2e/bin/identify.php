<?php

/*
 * Muestra la identidad efectiva del proceso E2E y termina.
 * No migra, no toma el lock y no escribe en la base.
 *
 * Uso (desde backend/, dentro del contenedor app):
 *   php tests/E2e/bin/identify.php
 */

use Tests\E2e\Support\E2eDatabaseGuard;
use Tests\E2e\Support\E2eEnvironment;

require dirname(__DIR__, 3).'/vendor/autoload.php';

try {
    $app = E2eEnvironment::bootGuardedApplication();
} catch (Throwable $exception) {
    fwrite(STDERR, $exception->getMessage().PHP_EOL);
    exit(1);
}

try {
    foreach (E2eDatabaseGuard::identityLines($app) as $line) {
        fwrite(STDOUT, $line.PHP_EOL);
    }
} finally {
    $app['db']->disconnect(E2eDatabaseGuard::CONNECTION);
}

exit(0);
