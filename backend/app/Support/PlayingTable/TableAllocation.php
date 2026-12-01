<?php

namespace App\Support\PlayingTable;

use Illuminate\Validation\ValidationException;

/**
 * Interruptor de TABLES-3. La única lectura del flag vive acá;
 * config/tdm.php es el único lugar que llama a env().
 */
final class TableAllocation
{
    public const DISABLED_MESSAGE = 'La asignación automática de mesas está deshabilitada.';

    public static function enabled(): bool
    {
        return (bool) config('tdm.table_allocation_enabled');
    }

    public static function ensureEnabled(): void
    {
        if (! self::enabled()) {
            throw ValidationException::withMessages([
                'table_allocation' => [self::DISABLED_MESSAGE],
            ]);
        }
    }
}
