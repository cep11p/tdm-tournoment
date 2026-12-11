<?php

/*
 * Lista los nombres de torneos de tdm_e2e.
 * No toma el lock y no escribe.
 *
 * Uso (dentro de app-e2e, desde backend/):
 *   php tests/E2e/bin/tournaments.php
 */

use Tests\E2e\Support\E2eDatabaseGuard;
use Tests\E2e\Support\E2eEnvironment;

require dirname(__DIR__, 3).'/vendor/autoload.php';

try {
    $app = E2eEnvironment::bootGuardedApplication();
    $connection = $app['db']->connection(E2eDatabaseGuard::CONNECTION);
    $database = (string) $connection->scalar('SELECT DATABASE()');
    $names = $connection->table('tournaments')->orderBy('name')->pluck('name')->all();
} catch (Throwable $exception) {
    fwrite(STDERR, $exception->getMessage().PHP_EOL);
    exit(1);
} finally {
    if (isset($app)) {
        $app['db']->disconnect(E2eDatabaseGuard::CONNECTION);
    }
}

fwrite(STDOUT, json_encode([
    'database' => $database,
    'names' => array_values(array_map(static fn (mixed $name): string => (string) $name, $names)),
], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR).PHP_EOL);

exit(0);
