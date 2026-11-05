<?php

namespace App\Support\Competition;

use App\Enums\CompetitionType;
use App\Models\Competition;
use App\Models\TeamTie;
use App\Models\TeamTieFormat;
use App\Models\TeamTieFormatSlot;
use App\Models\TeamTieGame;
use App\Support\TeamTie\TeamTieFormatValidator;
use Illuminate\Validation\ValidationException;

final class TeamCompetitionSchedulingGuard
{
    public const FORMAT_REQUIRED_MESSAGE = 'La competencia por equipos debe tener un formato de enfrentamiento configurado.';

    public const FORMAT_MISMATCH_MESSAGE = 'Los enfrentamientos existentes del grupo no coinciden con el formato de enfrentamiento de la competencia.';

    public static function ensureGamesRoundRobinAllowed(Competition $competition): void
    {
        if (self::isTeamCompetition($competition)) {
            throw ValidationException::withMessages([
                'group' => ['La generación de partidos individuales no aplica a competencias por equipos.'],
            ]);
        }
    }

    public static function ensureFormatConfigured(Competition $competition): void
    {
        if (! self::isTeamCompetition($competition)) {
            return;
        }

        if ($competition->team_tie_format_id === null) {
            throw ValidationException::withMessages([
                'competition' => [self::FORMAT_REQUIRED_MESSAGE],
            ]);
        }

        $format = TeamTieFormat::query()
            ->whereKey($competition->team_tie_format_id)
            ->where('active', true)
            ->with('slots')
            ->first();

        if ($format === null) {
            throw ValidationException::withMessages([
                'competition' => ['El formato de enfrentamiento configurado no está disponible.'],
            ]);
        }

        TeamTieFormatValidator::ensureValid($format);
    }

    /**
     * Antes de completar un fixture existente, verifica que los enfrentamientos
     * ya generados respeten el formato vigente (mismo formato, snapshot y slots),
     * para que los nuevos enfrentamientos sean homogéneos con los anteriores.
     *
     * @param  iterable<int, TeamTie>  $existingTeamTies  con teamTieGames cargados
     */
    public static function ensureExistingTeamTiesMatchFormat(iterable $existingTeamTies, TeamTieFormat $format): void
    {
        $expectedSlots = $format->slots
            ->sortBy('slot_order')
            ->map(fn (TeamTieFormatSlot $slot): string => self::slotKey((int) $slot->slot_order, $slot->modality))
            ->values()
            ->all();

        foreach ($existingTeamTies as $teamTie) {
            $actualSlots = $teamTie->teamTieGames
                ->sortBy('slot_order')
                ->map(fn (TeamTieGame $teamTieGame): string => self::slotKey((int) $teamTieGame->slot_order, $teamTieGame->modality))
                ->values()
                ->all();

            $matches = (int) $teamTie->team_tie_format_id === (int) $format->id
                && (int) $teamTie->victories_required === (int) $format->victories_required
                && $actualSlots === $expectedSlots;

            if (! $matches) {
                throw ValidationException::withMessages([
                    'group' => [self::FORMAT_MISMATCH_MESSAGE],
                ]);
            }
        }
    }

    public static function ensureRoundRobinAllowed(Competition $competition): void
    {
        if (! self::isTeamCompetition($competition)) {
            return;
        }

        self::ensureFormatConfigured($competition);
    }

    private static function slotKey(int $slotOrder, mixed $modality): string
    {
        return sprintf('%d:%s', $slotOrder, $modality instanceof \BackedEnum ? $modality->value : (string) $modality);
    }

    private static function isTeamCompetition(Competition $competition): bool
    {
        $type = $competition->type instanceof CompetitionType
            ? $competition->type
            : CompetitionType::from((string) $competition->type);

        return $type === CompetitionType::Team;
    }
}
