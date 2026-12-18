<?php

namespace App\Support\Competition;

use App\Enums\CompetitionFormat;
use App\Enums\CompetitionType;
use App\Enums\GameStatus;
use App\Enums\ThirdPlaceMode;
use App\Models\Competition;
use App\Models\Game;
use App\Models\Tournament;
use App\Support\Bracket\GroupKnockoutDrawBuilder;
use Illuminate\Support\Collection;
use Illuminate\Validation\ValidationException;

final class CompetitionStructureGuard
{
    public const LOCK_MESSAGE = 'No se puede modificar la estructura de la competencia porque ya tiene partidos iniciados o finalizados.';

    /**
     * @var list<string>
     */
    public const STRUCTURAL_FIELDS = [
        'category_id',
        'type',
        'team_size',
        'team_tie_format_id',
        'format',
        'points_per_set',
        'qualified_per_group',
        'group_stage_best_of',
        'knockout_stage_best_of',
        'semifinal_best_of',
        'final_best_of',
        'third_place_mode',
    ];

    public static function hasRealStartedGames(Competition $competition): bool
    {
        return self::applyRealStartedGameConstraint($competition->games())->exists();
    }

    public static function tournamentHasRealStartedGames(Tournament $tournament): bool
    {
        return $tournament->competitions()
            ->whereHas('games', function ($query): void {
                self::applyRealStartedGameConstraint($query);
            })
            ->exists();
    }

    private static function applyRealStartedGameConstraint($query)
    {
        return $query
            ->where(function ($query): void {
                $query->where('is_bye', false)
                    ->orWhereNull('is_bye');
            })
            ->whereIn('status', [GameStatus::InProgress, GameStatus::Finished]);
    }

    public static function isRealStartedGame(Game $game): bool
    {
        return ! $game->is_bye && in_array($game->status, [GameStatus::InProgress, GameStatus::Finished], true);
    }

    public static function isStructureEditable(Competition $competition): bool
    {
        return ! self::hasRealStartedGames($competition);
    }

    public static function structureLockReason(Competition $competition): ?string
    {
        return self::isStructureEditable($competition) ? null : self::LOCK_MESSAGE;
    }

    public static function ensureEditable(Competition $competition, string $field = 'competition'): void
    {
        if (! self::isStructureEditable($competition)) {
            throw ValidationException::withMessages([
                $field => [self::LOCK_MESSAGE],
            ]);
        }
    }

    /**
     * Con 2 clasificados, el cuadro solo admite una cantidad de grupos potencia de 2.
     * No forma parte de ensureEditable(): mientras no haya un partido real iniciado,
     * la configuración incompatible tiene que poder corregirse.
     *
     * $groupCount null cuenta los grupos ya persistidos. La generación aleatoria
     * pasa la cantidad pedida, porque esos grupos todavía no existen.
     */
    public static function ensureGroupCountAllowsKnockout(
        Competition $competition,
        ?int $groupCount = null,
        string $field = 'groups_count',
        bool $onlyIfStructureStillOpen = false,
    ): void {
        if ($onlyIfStructureStillOpen && self::hasRealStartedGames($competition)) {
            return;
        }

        $format = $competition->format instanceof CompetitionFormat
            ? $competition->format
            : CompetitionFormat::from((string) $competition->format);

        if (! $format->hasGroupStage() || (int) $competition->qualified_per_group !== 2) {
            return;
        }

        $count = $groupCount ?? $competition->groups()->count();

        if (GroupKnockoutDrawBuilder::isPowerOfTwo($count)) {
            return;
        }

        $label = $count === 1 ? 'grupo' : 'grupos';

        throw ValidationException::withMessages([
            $field => [
                sprintf(
                    'Con dos clasificados por grupo, la cantidad de grupos debe ser compatible con la llave eliminatoria (1, 2, 4, 8, 16...). Actualmente hay %d %s.',
                    $count,
                    $label,
                ),
            ],
        ]);
    }

    /**
     * Campos estructurales presentes en $input cuyo valor difiere del vigente.
     *
     * @param  array<string, mixed>  $input
     * @param  list<string>  $fields
     * @return list<string>
     */
    public static function changedFields(Competition $competition, array $input, array $fields = self::STRUCTURAL_FIELDS): array
    {
        return array_values(array_filter(
            $fields,
            static fn (string $field): bool => array_key_exists($field, $input)
                && self::fieldChanged($competition, $field, $input[$field]),
        ));
    }

    /**
     * Validación definitiva de los cambios estructurales, con los partidos
     * de la competencia ya bloqueados. Mismos campos y mensajes que la
     * validación temprana de UpdateCompetitionRequest.
     *
     * @param  list<string>  $changedFields
     * @param  Collection<int, Game>  $lockedGames
     */
    public static function ensureChangesAllowed(Competition $competition, array $changedFields, Collection $lockedGames): void
    {
        $errors = [];
        $teamFields = array_intersect($changedFields, TeamCompetitionStructureGuard::FORMAT_FIELDS);

        if ($teamFields !== [] && TeamCompetitionStructureGuard::hasTeamTies($competition)) {
            foreach ($teamFields as $field) {
                $errors[$field][] = TeamCompetitionStructureGuard::FORMAT_LOCK_MESSAGE;
            }
        }

        if ($lockedGames->contains(static fn (Game $game): bool => self::isRealStartedGame($game))) {
            foreach ($changedFields as $field) {
                $errors[$field][] = self::LOCK_MESSAGE;
            }
        }

        if ($errors !== []) {
            throw ValidationException::withMessages($errors);
        }
    }

    private static function fieldChanged(Competition $competition, string $field, mixed $value): bool
    {
        if ($field === 'format') {
            return CompetitionFormat::from((string) $value)->normalized() !== $competition->format->normalized();
        }

        if ($field === 'type') {
            $currentType = $competition->type instanceof CompetitionType
                ? $competition->type
                : CompetitionType::from((string) $competition->type);

            return CompetitionType::from((string) $value) !== $currentType;
        }

        if ($field === 'third_place_mode') {
            $currentMode = $competition->third_place_mode instanceof ThirdPlaceMode
                ? $competition->third_place_mode
                : ThirdPlaceMode::from((string) $competition->third_place_mode);

            return ThirdPlaceMode::from((string) $value) !== $currentMode;
        }

        return (int) $value !== (int) $competition->{$field};
    }
}
