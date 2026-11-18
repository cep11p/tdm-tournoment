<?php

namespace App\Enums;

/**
 * Motivo del traslado de un grupo a otra mesa (TABLES-3).
 */
enum GroupTableMoveReason: string
{
    case Manual = 'manual';
    case TableFailure = 'table_failure';
}
