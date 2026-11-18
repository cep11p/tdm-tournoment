<?php

namespace App\Enums;

/**
 * Origen de una reconciliación de mesas (campo `trigger` de la auditoría, TABLES-3).
 */
enum TableAllocationTrigger: string
{
    case Automatic = 'automatic';
    case Resume = 'resume';
    case ManualRecalculation = 'manual_recalculation';
    case Regeneration = 'regeneration';
    case TableFailure = 'table_failure';
    case GroupFinished = 'group_finished';
    case Manual = 'manual';
}
