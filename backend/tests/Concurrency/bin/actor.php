<?php

/*
 * Actor de la suite de concurrencia: proceso PHP independiente que ejecuta
 * una tarea (tests/Concurrency/Actors) con su propia conexión a
 * tdm_concurrency, verificada por la salvaguarda. Lo lanza ActorProcess; no
 * se ejecuta a mano.
 *
 * Argumento: especificación JSON codificada en base64 (ver ActorProcess).
 * Salida: una línea con ActorResult::MARKER y el resultado en JSON.
 */

use Tests\Concurrency\Support\ActorRuntime;

require dirname(__DIR__, 3).'/vendor/autoload.php';

$spec = json_decode((string) base64_decode((string) ($argv[1] ?? ''), true), true);

if (! is_array($spec)) {
    fwrite(STDERR, 'Actor: especificación inválida.'.PHP_EOL);
    exit(1);
}

exit(ActorRuntime::run($spec));
