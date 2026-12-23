<?php

namespace App\Data\Bracket;

final class GroupKnockoutDrawResult
{
    /**
     * `matches` lista los cruces con al menos un participante (partido o BYE).
     * `emptyMatchNumbers` lista, en orden, los números de partido de primera
     * ronda que quedaron sin ningún participante: conservan su posición en la
     * llave pero no se materializan como partido ni enfrentamiento.
     *
     * @param  list<BracketDrawMatchData>  $matches
     * @param  list<int>  $emptyMatchNumbers
     */
    public function __construct(
        public int $bracketSize,
        public int $byesCount,
        public string $firstRoundLabel,
        public array $matches,
        public array $emptyMatchNumbers = [],
    ) {}
}
