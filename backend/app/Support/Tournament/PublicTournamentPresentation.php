<?php

namespace App\Support\Tournament;

use App\Enums\TournamentStatus;

final class PublicTournamentPresentation
{
    /**
     * @return array{code: string, label: string}
     */
    public static function status(TournamentStatus|string $status): array
    {
        $value = $status instanceof TournamentStatus
            ? $status
            : TournamentStatus::from($status);

        return match ($value) {
            TournamentStatus::Draft => ['code' => TournamentStatus::Draft->value, 'label' => 'Próximamente'],
            TournamentStatus::InProgress => ['code' => TournamentStatus::InProgress->value, 'label' => 'En curso'],
            TournamentStatus::Finished => ['code' => TournamentStatus::Finished->value, 'label' => 'Finalizado'],
        };
    }
}
