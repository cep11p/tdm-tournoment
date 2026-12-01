<?php

use App\Http\Middleware\AuthenticateKeycloak;
use App\Http\Middleware\EnsurePermission;
use App\Http\Middleware\EnsureTableAllocationEnabled;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;

return Application::configure(basePath: dirname(__DIR__))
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
