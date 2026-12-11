<?php

use App\Http\Middleware\AuthenticateKeycloak;
use App\Http\Middleware\EnsurePermission;
use App\Http\Middleware\EnsureTableAllocationEnabled;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Tests\E2e\Support\E2eEnvironment;
use Tests\E2e\Support\E2eStackGuard;

$app = Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        api: __DIR__.'/../routes/api.php',
        web: __DIR__.'/../routes/web.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->alias([
            'auth.keycloak' => AuthenticateKeycloak::class,
            'permission' => EnsurePermission::class,
            'table.allocation' => EnsureTableAllocationEnabled::class,
        ]);

        $middleware->group('auth.tournaments.manage', [
            'auth.keycloak',
            'permission:tournaments.manage',
        ]);

        $middleware->group('auth.competitions.manage', [
            'auth.keycloak',
            'permission:competitions.manage',
        ]);

        $middleware->group('auth.matches.record_result', [
            'auth.keycloak',
            'permission:matches.record_result',
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        //
    })->create();

// El marcador identifica a app-e2e aunque falten las variables. Sin el
// contrato, no se aísla y no se sigue: Laravel no llega a leer .env.
// El proceso de desarrollo no tiene el marcador ni carga tests/. Los
// scripts E2E que corren ahí marcan E2E_STACK antes de llegar acá.
// La ruta es E2eEnvironment::MARKER; las guardas entran por archivo.
if (is_file('/run/tdm-e2e') || getenv('E2E_STACK') === 'true') {
    require_once __DIR__.'/e2e.php';
    e2e_require_guards();

    if (E2eStackGuard::markerPresent()) {
        E2eStackGuard::assertProcessEnvironment();
        E2eEnvironment::isolate($app);
    } elseif (E2eEnvironment::isActive()) {
        E2eEnvironment::isolate($app);
    }
}

return $app;
