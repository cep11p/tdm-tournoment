<?php

namespace Tests\Concurrency\Actors;

use Illuminate\Database\Connection;
use Illuminate\Foundation\Application;

/**
 * Contexto de un actor: la aplicación arrancada contra tdm_concurrency, la
 * conexión principal (la de las transacciones probadas, con barreras) y la
 * conexión de control (sin barreras).
 */
final class ActorContext
{
    public function __construct(
        public readonly Application $app,
        public readonly string $runId,
        public readonly string $actor,
        public readonly Connection $main,
        public readonly Connection $control,
    ) {}

    /**
     * La suite arranca con TABLES-3 encendido. Un actor lo apaga solo si
     * el argumento viene informado, después del boot.
     *
     * @param  array<string, mixed>  $arguments
     */
    public function useTableAllocation(array $arguments): void
    {
        if (array_key_exists('table_allocation_enabled', $arguments)) {
            config(['tdm.table_allocation_enabled' => (bool) $arguments['table_allocation_enabled']]);
        }
    }
}
