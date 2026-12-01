<?php

/*
 * Bootstrap de phpunit.concurrency.xml. Aplica el entorno de
 * tests/Concurrency/environment.php y ejecuta la salvaguarda de base de datos
 * antes de cargar cualquier test: si la conexión efectiva no es
 * tdm_concurrency, la suite termina sin ejecutar nada.
 */

use Illuminate\Foundation\Bootstrap\HandleExceptions;
use Illuminate\Support\Facades\Facade;
use Tests\Concurrency\Support\ConcurrencyEnvironment;

require dirname(__DIR__, 2).'/vendor/autoload.php';

try {
    $app = ConcurrencyEnvironment::bootGuardedApplication();
} catch (Throwable $exception) {
    fwrite(STDERR, PHP_EOL.$exception->getMessage().PHP_EOL);
    exit(1);
}

// Cada test crea su propia aplicación; esta solo validó la configuración.
// Se restauran los manejadores globales de errores y excepciones que instaló
// el arranque, para que PHPUnit no los detecte como modificados por los tests.
$app['db']->disconnect();
HandleExceptions::flushState();
$app->flush();
Facade::clearResolvedInstances();
Facade::setFacadeApplication(null);
unset($app);
