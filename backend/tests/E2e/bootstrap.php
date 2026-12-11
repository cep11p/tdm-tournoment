<?php

/*
 * Bootstrap de phpunit.e2e.xml. Aplica el entorno de tests/E2e/environment.php
 * y ejecuta la salvaguarda antes de cargar cualquier test: si la conexión
 * efectiva no es tdm_e2e, la suite termina sin ejecutar nada.
 */

use Illuminate\Foundation\Bootstrap\HandleExceptions;
use Illuminate\Support\Facades\Facade;
use Tests\E2e\Support\E2eDatabaseGuard;
use Tests\E2e\Support\E2eEnvironment;

require dirname(__DIR__, 2).'/vendor/autoload.php';

try {
    $app = E2eEnvironment::bootGuardedApplication();
} catch (Throwable $exception) {
    fwrite(STDERR, PHP_EOL.$exception->getMessage().PHP_EOL);
    exit(1);
}

$app['db']->disconnect(E2eDatabaseGuard::CONNECTION);
HandleExceptions::flushState();
$app->flush();
Facade::clearResolvedInstances();
Facade::setFacadeApplication(null);
unset($app);
