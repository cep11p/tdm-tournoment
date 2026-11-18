<?php

namespace App\Enums;

/**
 * Motivo de liberación de la mesa de un grupo (TABLES-3).
 */
enum GroupTableReleaseReason: string
{
    case Completed = 'completed';
    case Regenerated = 'regenerated';
    case TableFailure = 'table_failure';
}
