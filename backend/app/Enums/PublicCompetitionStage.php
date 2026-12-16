<?php

namespace App\Enums;

enum PublicCompetitionStage: string
{
    case GroupStage = 'group_stage';

    case AwaitingKnockout = 'awaiting_knockout';

    case Knockout = 'knockout';

    public function label(): string
    {
        return match ($this) {
            self::GroupStage => 'Fase de grupos',
            self::AwaitingKnockout => 'Esperando eliminatorias',
            self::Knockout => 'Eliminatorias',
        };
    }
}
