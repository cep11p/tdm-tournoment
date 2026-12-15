<?php

namespace App\Support\TeamTie;

use App\Models\Game;
use App\Models\TeamTieGame;
use App\Models\TeamTieGameMember;
use Illuminate\Validation\ValidationException;

/**
 * SPORT-03: un partido interno solo admite sets con alineación completa.
 *
 * Debe invocarse dentro de la transacción de la carga, con el Game ya
 * bloqueado. Toma TeamTieGame y después sus integrantes, ambos FOR UPDATE,
 * para leer la alineación confirmada. SetTeamTieGameLineupAction bloquea
 * el mismo TeamTieGame antes de reemplazar integrantes.
 */
final class TeamTieGameLineupCompleteGuard
{
    public const MESSAGE = 'El partido debe tener sus integrantes definidos antes de registrar resultados.';

    public static function ensureCompleteForSet(Game $game): void
    {
        $teamTieGame = TeamTieGame::query()
            ->where('game_id', $game->id)
            ->lockForUpdate()
            ->first();

        if ($teamTieGame === null) {
            return;
        }

        $members = TeamTieGameMember::query()
            ->where('team_tie_game_id', $teamTieGame->id)
            ->orderBy('id')
            ->lockForUpdate()
            ->get();

        $teamTieGame->setRelation('members', $members);

        if (! $teamTieGame->isLineupComplete()) {
            throw ValidationException::withMessages([
                'game' => [self::MESSAGE],
            ]);
        }
    }
}
