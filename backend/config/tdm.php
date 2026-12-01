<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Asignación automática de mesas (TABLES-3)
    |--------------------------------------------------------------------------
    |
    | Con false el motor queda en standby: no reconcilia, no toma sus locks
    | ni modifica la cola. El catálogo de mesas y el ciclo deportivo siguen.
    |
    */

    'table_allocation_enabled' => filter_var(env('TABLE_ALLOCATION_ENABLED', false), FILTER_VALIDATE_BOOLEAN),

];
