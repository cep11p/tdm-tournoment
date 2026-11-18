<?php

namespace App\Enums;

/**
 * Motivos por los que un grupo con partidos abiertos no es elegible para
 * recibir mesa (TABLES-3). Los códigos forman parte del contrato de la API.
 */
enum GroupTableIneligibilityReason: string
{
    case FixtureMissing = 'fixture_missing';
    case FixtureIncomplete = 'fixture_incomplete';
    case NotEnoughActive = 'not_enough_active';
    case PendingCheckIn = 'pending_check_in';
    case NoDisputableGames = 'no_disputable_games';

    public function message(): string
    {
        return match ($this) {
            self::FixtureMissing => 'El grupo no tiene partidos generados.',
            self::FixtureIncomplete => 'El fixture del grupo está incompleto.',
            self::NotEnoughActive => 'El grupo necesita al menos dos participantes activos.',
            self::PendingCheckIn => 'Faltan participantes por acreditar.',
            self::NoDisputableGames => 'No hay partidos con todos sus participantes acreditados.',
        };
    }
}
