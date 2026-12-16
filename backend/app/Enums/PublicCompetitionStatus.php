<?php

namespace App\Enums;

enum PublicCompetitionStatus: string
{
    case Upcoming = 'upcoming';

    case InProgress = 'in_progress';

    case Completed = 'completed';

    case NotPlayed = 'not_played';

    public function label(): string
    {
        return match ($this) {
            self::Upcoming => 'Próximamente',
            self::InProgress => 'En curso',
            self::Completed => 'Finalizada',
            self::NotPlayed => 'No disputada',
        };
    }
}
