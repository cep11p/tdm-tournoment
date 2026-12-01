<?php

/*
 * Proceso PHP independiente para validar el entorno de concurrencia.
 * Arranca Laravel con su propia conexión a tdm_concurrency (con la
 * salvaguarda) y responde una línea JSON.
 *
 * Comandos:
 *   connection             id de conexión, base y usuario efectivos
 *   try-lock <nombre>      GET_LOCK(<nombre>, 0): 1 si lo obtuvo, 0 si otro lo tiene
 *   count-cache <clave>    filas de la tabla cache con esa clave (datos confirmados)
 *   table-allocation       flag efectivo de TABLES-3 en este proceso
 */

use Illuminate\Support\Facades\DB;
use Tests\Concurrency\Support\ConcurrencyEnvironment;

require dirname(__DIR__, 3).'/vendor/autoload.php';

try {
    ConcurrencyEnvironment::bootGuardedApplication();

    $command = $argv[1] ?? 'connection';

    $result = match ($command) {
        'connection' => (array) DB::selectOne(
            'SELECT CONNECTION_ID() AS connection_id, DATABASE() AS current_database, CURRENT_USER() AS current_user_name',
        ),
        'try-lock' => [
            'acquired' => (int) DB::selectOne('SELECT GET_LOCK(?, 0) AS acquired', [$argv[2] ?? ''])->acquired,
        ],
        'count-cache' => [
            'count' => DB::table('cache')->where('key', $argv[2] ?? '')->count(),
        ],
        'table-allocation' => [
            'enabled' => (bool) config('tdm.table_allocation_enabled'),
            'env' => getenv('TABLE_ALLOCATION_ENABLED'),
        ],
        default => throw new InvalidArgumentException("Comando desconocido: {$command}"),
    };

    fwrite(STDOUT, json_encode($result, JSON_THROW_ON_ERROR).PHP_EOL);
    exit(0);
} catch (Throwable $exception) {
    fwrite(STDERR, $exception->getMessage().PHP_EOL);
    exit(1);
}
