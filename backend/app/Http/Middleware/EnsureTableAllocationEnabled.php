<?php

namespace App\Http\Middleware;

use App\Support\PlayingTable\TableAllocation;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Oculta los endpoints de asignación cuando TABLES-3 está en standby.
 * Va después de autenticación y permisos: el flag no autoriza ni reemplaza un permiso.
 */
final class EnsureTableAllocationEnabled
{
    public function handle(Request $request, Closure $next): Response
    {
        if (! TableAllocation::enabled()) {
            abort(404);
        }

        return $next($request);
    }
}
