<?php

namespace App\Support\Group;

use App\Models\Group;
use App\Models\PlayingTable;
use Illuminate\Validation\ValidationException;

/**
 * Reglas y mensajes de la asignación automática de mesas por grupo
 * (TABLES-3): traslado, falla de mesa, habilitación excepcional y
 * restricción de la carga de sets (regla 7).
 */
final class GroupPlayingTableGuard
{
    public const TABLE_ALLOCATION_GROUP_ONLY_MESSAGE = 'La asignación de mesas solo está disponible para grupos de singles o dobles en fase de grupos.';

    public const NO_ASSIGNED_TABLE_MESSAGE = 'El grupo no tiene mesa asignada. La asignación es automática.';

    public const TABLE_INACTIVE_MESSAGE = 'La mesa no está disponible para asignaciones.';

    public const TABLE_OTHER_TOURNAMENT_MESSAGE = 'La mesa no pertenece al torneo del grupo.';

    public const TABLE_ASSIGNED_TO_OTHER_GROUP_MESSAGE = 'La mesa ya está asignada a otro grupo.';

    public const TABLE_ALREADY_INACTIVE_MESSAGE = 'La mesa ya está inactiva.';

    public const DEACTIVATE_RESERVED_TABLE_MESSAGE = 'No se puede desactivar la mesa porque está asignada a un grupo. Usá “Reportar falla”.';

    public const DELETE_RESERVED_TABLE_MESSAGE = 'No se puede eliminar la mesa porque está asignada a un grupo.';

    public const EXCEPTION_GROUP_HAS_TABLE_MESSAGE = 'El grupo ya tiene mesa asignada.';

    public const EXCEPTION_NO_OPEN_GAMES_MESSAGE = 'El grupo no tiene partidos pendientes.';

    public const REVOKE_EXCEPTION_WITH_TABLE_MESSAGE = 'No se puede revocar la habilitación porque el grupo ya tiene mesa asignada.';

    public const NO_CHECK_IN_EXCEPTION_MESSAGE = 'El grupo no tiene una habilitación excepcional.';

    public const SET_BLOCKED_BY_CHECK_IN_EXCEPTION_MESSAGE = 'No se puede cargar el resultado: el grupo está habilitado excepcionalmente y hay participantes sin acreditar en este partido.';

    /**
     * Rechaza con 422 `group` si el grupo no participa de la asignación
     * automática de mesas (singles o dobles con fase de grupos).
     */
    public static function ensureTableAllocationGroup(Group $group): void
    {
        if (! GroupTableEligibility::isSupported($group)) {
            throw ValidationException::withMessages([
                'group' => [self::TABLE_ALLOCATION_GROUP_ONLY_MESSAGE],
            ]);
        }
    }

    /**
     * Mesa de destino de un traslado (manual o por falla): del torneo, activa
     * y sin otro grupo. Se invoca con el torneo y la mesa bloqueados; la
     * ocupación se lee sin bloquear porque toda escritura de
     * `groups.playing_table_id` toma antes el lock del torneo. El índice único
     * sigue siendo la última defensa.
     *
     * @param  string  $field  Clave del error 422.
     */
    public static function ensureMoveTarget(
        ?PlayingTable $target,
        int $tournamentId,
        int $movingGroupId,
        string $field,
    ): PlayingTable {
        if ($target === null || (int) $target->tournament_id !== $tournamentId) {
            throw ValidationException::withMessages([
                $field => [self::TABLE_OTHER_TOURNAMENT_MESSAGE],
            ]);
        }

        if (! $target->active) {
            throw ValidationException::withMessages([
                $field => [self::TABLE_INACTIVE_MESSAGE],
            ]);
        }

        $assignedToOther = Group::query()
            ->where('playing_table_id', $target->id)
            ->whereKeyNot($movingGroupId)
            ->exists();

        if ($assignedToOther) {
            throw ValidationException::withMessages([
                $field => [self::TABLE_ASSIGNED_TO_OTHER_GROUP_MESSAGE],
            ]);
        }

        return $target;
    }
}
