<?php

namespace App\Support\Bracket;

use App\Data\Bracket\CanonicalGroupData;
use App\Data\Competition\GroupQualifierData;
use App\Models\Group;
use Illuminate\Support\Collection;
use InvalidArgumentException;

final class GroupQualifierCanonicalOrder
{
    /**
     * Orden canónico de grupos para resolver el groupIndex de una plantilla:
     * agrupar por groupId, ordenar por groupName y reindexar a 0..N-1.
     *
     * No hay letra persistida ni group_index en base de datos: el índice
     * de la plantilla se interpreta exclusivamente contra este orden.
     *
     * Deriva los grupos de los clasificados efectivos: un grupo sin
     * clasificados no aparece. Las decisiones estructurales (cantidad de
     * grupos, plantilla) se toman con structuralGroups().
     *
     * @param  Collection<int, GroupQualifierData>  $qualifiers
     * @return Collection<int, Collection<int, GroupQualifierData>>
     */
    public static function groups(Collection $qualifiers): Collection
    {
        return $qualifiers
            ->groupBy(fn (GroupQualifierData $qualifier): int => $qualifier->groupId)
            ->sortBy(
                fn (Collection $groupQualifiers): string => $groupQualifiers->first()->groupName,
            )
            ->values();
    }

    /**
     * Universo estructural: todos los grupos reales, con el mismo criterio de
     * orden que groups() (por nombre) y reindexados a 0..N-1. Cada grupo lleva
     * sus clasificados efectivos; uno sin clasificados elegibles conserva su
     * posición y no desplaza el índice de los grupos posteriores.
     *
     * @param  Collection<int, Group>  $groups
     * @param  Collection<int, GroupQualifierData>  $qualifiers
     * @return Collection<int, CanonicalGroupData>
     */
    public static function structuralGroups(Collection $groups, Collection $qualifiers): Collection
    {
        $qualifiersByGroup = $qualifiers->groupBy(
            fn (GroupQualifierData $qualifier): int => $qualifier->groupId,
        );

        $groupIds = $groups->map(fn (Group $group): int => (int) $group->id);
        $foreignGroupIds = $qualifiersByGroup->keys()->diff($groupIds);

        if ($foreignGroupIds->isNotEmpty()) {
            throw new InvalidArgumentException(sprintf(
                'Hay clasificados de grupos fuera del universo estructural: %s.',
                $foreignGroupIds->implode(', '),
            ));
        }

        return $groups
            ->sortBy(fn (Group $group): string => (string) $group->name)
            ->values()
            ->map(fn (Group $group, int $index): CanonicalGroupData => new CanonicalGroupData(
                groupIndex: $index,
                groupId: (int) $group->id,
                groupName: (string) $group->name,
                qualifiers: $qualifiersByGroup->get((int) $group->id, collect())->values(),
            ));
    }
}
