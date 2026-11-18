<?php

namespace App\Enums;

/**
 * Efecto de una falla de mesa sobre el grupo que la usaba (TABLES-3).
 */
enum PlayingTableFailureOutcome: string
{
    /** El grupo pasó a la mesa indicada. */
    case Moved = 'moved';
    /** El grupo volvió a la cola con su prioridad original. */
    case Queued = 'queued';
    /** Ningún grupo usaba la mesa. */
    case None = 'none';
}
