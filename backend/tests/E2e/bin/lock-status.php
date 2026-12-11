<?php

/*
 * Dice quién tiene el lock, o si esta ejecución es la dueña.
 * No toma el lock y no escribe en la base.
 *
 * Sin argumentos: {"owner": <id|null>}
 * Con el run-id: exige heartbeat vigente y que IS_USED_LOCK sea esa conexión.
 * Si no lo es, termina con estado 1 y no migra.
 *
 * Uso (dentro de app-e2e, desde backend/):
 *   php tests/E2e/bin/lock-status.php
 *   php tests/E2e/bin/lock-status.php <run-id>
 */

use Tests\E2e\Support\E2eEnvironment;
use Tests\E2e\Support\E2eSuiteRun;

require dirname(__DIR__, 3).'/vendor/autoload.php';

try {
    $app = E2eEnvironment::bootGuardedApplication();
    $runId = $argv[1] ?? '';

    if (is_string($runId) && $runId !== '') {
        $owned = E2eSuiteRun::requireOwned($app, $runId);
        $payload = ['owner' => $owned['connectionId'], 'owned' => true];
    } else {
        $payload = ['owner' => E2eSuiteRun::heldBy($app), 'owned' => false];
    }
} catch (Throwable $exception) {
    fwrite(STDERR, $exception->getMessage().PHP_EOL);
    exit(1);
} finally {
    if (isset($app)) {
        $app['db']->disconnect();
    }
}

fwrite(STDOUT, json_encode($payload, JSON_THROW_ON_ERROR).PHP_EOL);

exit(0);
