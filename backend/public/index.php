<?php

use Illuminate\Foundation\Application;
use Illuminate\Http\Request;
use Tests\E2e\Support\E2eStackGuard;

define('LARAVEL_START', microtime(true));

// Sin el marcador el orden es el de Laravel: mantenimiento y después Composer.
// La ruta es E2eEnvironment::MARKER. No se carga tests/ para leerla.
if (! is_file('/run/tdm-e2e')) {
    if (file_exists($maintenance = __DIR__.'/../storage/framework/maintenance.php')) {
        require $maintenance;
    }
} else {
    require __DIR__.'/../bootstrap/e2e.php';
    e2e_require_guards();
    E2eStackGuard::abortHttpIfMarked();

    $storagePath = getenv('LARAVEL_STORAGE_PATH');

    if (! is_string($storagePath) || $storagePath === '') {
        if (! headers_sent()) {
            http_response_code(500);
            header('Content-Type: text/plain; charset=UTF-8');
        }

        echo "E2E sin entorno aislado.\n";
        file_put_contents('php://stderr', "Salvaguarda de E2E: falta LARAVEL_STORAGE_PATH. No se leyó backend/.env. Operación cancelada.\n");
        exit(0);
    }

    if (file_exists($maintenance = $storagePath.'/framework/maintenance.php')) {
        require $maintenance;
    }
}

require __DIR__.'/../vendor/autoload.php';

/** @var Application $app */
$app = require_once __DIR__.'/../bootstrap/app.php';

$app->handleRequest(Request::capture());
