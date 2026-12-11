<?php

/*
 * Recrea el esquema de tdm_e2e y carga los seeders de demostración.
 *
 * Uso (desde backend/, dentro del contenedor app):
 *   php tests/E2e/bin/reset.php
 *
 * La salvaguarda se ejecuta antes de migrar. Si la conexión efectiva no es
 * tdm_e2e con su usuario dedicado, el script termina sin DROP. Una segunda
 * ejecución simultánea termina sin DROP porque no obtiene el lock.
 */

use Tests\E2e\Support\E2eReset;

require dirname(__DIR__, 3).'/vendor/autoload.php';

try {
    $status = E2eReset::run();
} catch (Throwable $exception) {
    fwrite(STDERR, $exception->getMessage().PHP_EOL);
    exit(1);
}

exit($status);
