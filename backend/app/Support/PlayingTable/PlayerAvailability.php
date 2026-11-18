<?php

namespace App\Support\PlayingTable;

use App\Models\Group;
use App\Support\Group\GroupTableEligibilityResult;

/**
 * Jugadores ocupados de un torneo (TABLES-3, reglas 16 a 19).
 *
 * Un jugador está ocupado mientras tenga partidos abiertos en un grupo con
 * mesa. Los partidos de grupos sin mesa y el arbitraje no ocupan. Cuando el
 * jugador termina sus partidos en ese grupo queda libre, aunque el grupo
 * siga jugando, porque deja de figurar en sus partidos abiertos.
 */
final class PlayerAvailability
{
    /** @var array<int, array<int, true>> player_id => [group_id => true] */
    private array $groupsByPlayer = [];

    /**
     * Ocupación inicial: los grupos que ya tienen mesa.
     *
     * @param  iterable<int, Group>  $groups
     * @param  array<int, GroupTableEligibilityResult>  $evaluations
     */
    public static function fromPlayingGroups(iterable $groups, array $evaluations): self
    {
        $availability = new self;

        foreach ($groups as $group) {
            $evaluation = $evaluations[(int) $group->id] ?? null;

            if ($group->playing_table_id !== null && $evaluation !== null) {
                $availability->occupy((int) $group->id, $evaluation->openGamePlayerIds);
            }
        }

        return $availability;
    }

    /**
     * Registra a los jugadores con partidos abiertos de un grupo con mesa.
     *
     * @param  list<int>  $playerIds
     */
    public function occupy(int $groupId, array $playerIds): void
    {
        foreach ($playerIds as $playerId) {
            $this->groupsByPlayer[(int) $playerId][$groupId] = true;
        }
    }

    /**
     * Jugadores de la lista que están ocupados en otro grupo con mesa.
     *
     * @param  list<int>  $playerIds
     * @return list<int>
     */
    public function busyPlayerIds(array $playerIds, ?int $exceptGroupId = null): array
    {
        $busy = [];

        foreach ($playerIds as $playerId) {
            if ($this->busyGroupIds((int) $playerId, $exceptGroupId) !== []) {
                $busy[] = (int) $playerId;
            }
        }

        sort($busy);

        return array_values(array_unique($busy));
    }

    /**
     * Grupos con mesa en los que el jugador tiene partidos abiertos, por id ascendente.
     *
     * @return list<int>
     */
    public function busyGroupIds(int $playerId, ?int $exceptGroupId = null): array
    {
        $groupIds = array_keys($this->groupsByPlayer[$playerId] ?? []);

        if ($exceptGroupId !== null) {
            $groupIds = array_values(array_filter($groupIds, static fn (int $id): bool => $id !== $exceptGroupId));
        }

        sort($groupIds);

        return $groupIds;
    }

    /**
     * Jugadores con partidos abiertos en dos o más grupos con mesa a la vez
     * (conflicto sobrevenido). Ordenados por jugador.
     *
     * @return list<array{player_id: int, group_ids: list<int>}>
     */
    public function conflicts(): array
    {
        $conflicts = [];

        foreach ($this->groupsByPlayer as $playerId => $groups) {
            if (count($groups) < 2) {
                continue;
            }

            $conflicts[] = [
                'player_id' => (int) $playerId,
                'group_ids' => $this->busyGroupIds((int) $playerId),
            ];
        }

        usort($conflicts, static fn (array $a, array $b): int => $a['player_id'] <=> $b['player_id']);

        return $conflicts;
    }
}
