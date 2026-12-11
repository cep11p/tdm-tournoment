<?php

/*
 * Imprime el contrato de tests/E2e/environment.php como exports de shell.
 * El entrypoint lo evalúa. No escribe otra cosa en stdout.
 */

require dirname(__DIR__, 3).'/vendor/autoload.php';

/** @var array<string, string> $variables */
$variables = require dirname(__DIR__).'/environment.php';

foreach ($variables as $name => $value) {
    if (in_array(preg_match('/^[A-Z0-9_]+$/', (string) $name), [0, false], true)) {
        fwrite(STDERR, "Nombre de variable E2E no exportable.\n");
        exit(1);
    }

    $value = (string) $value;

    if (str_contains($value, "\0") || str_contains($value, "\n") || str_contains($value, "\r")) {
        fwrite(STDERR, "Valor de variable E2E no exportable.\n");
        exit(1);
    }

    echo 'export '.$name."='".str_replace("'", "'\\''", $value)."'\n";
}
