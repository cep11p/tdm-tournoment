<?php

/**
 * Carga las guardas E2E por archivo, sin autoload-dev.
 * Solo lo incluyen index.php, bootstrap/app.php y AppServiceProvider
 * cuando hay marcador o E2E_STACK. Si falta un archivo, no se sigue.
 */
function e2e_require_guards(): void
{
    static $ready = false;

    if ($ready) {
        return;
    }

    $dir = dirname(__DIR__).'/tests/E2e/Support';

    foreach (['E2eEnvironment.php', 'E2eDatabaseGuard.php', 'E2eStackGuard.php'] as $file) {
        $path = $dir.'/'.$file;

        if (! is_file($path)) {
            throw new RuntimeException(
                'Salvaguarda de E2E: falta tests/E2e/Support/'.$file
                .'. No se leyó backend/.env. Operación cancelada.',
            );
        }

        require_once $path;
    }

    $ready = true;
}
