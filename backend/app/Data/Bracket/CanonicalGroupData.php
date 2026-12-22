<?php

namespace App\Data\Bracket;

use App\Data\Competition\GroupQualifierData;
use Illuminate\Support\Collection;

/**
 * Grupo real de la competencia en su posición canónica, con sus clasificados
 * efectivos. Un grupo sin clasificados elegibles conserva su posición con una
 * colección vacía: la elegibilidad no altera el universo estructural.
 */
final class CanonicalGroupData
{
    /**
     * @param  Collection<int, GroupQualifierData>  $qualifiers
     */
    public function __construct(
        public int $groupIndex,
        public int $groupId,
        public string $groupName,
        public Collection $qualifiers,
    ) {}

    public function hasQualifiers(): bool
    {
        return $this->qualifiers->isNotEmpty();
    }
}
