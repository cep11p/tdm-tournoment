<?php

namespace App\Support\Bracket;

final class BracketPositionSupport
{
    public static function destinationMatchNumber(int $sourceMatch): int
    {
        return (int) (floor(($sourceMatch - 1) / 2) + 1);
    }

    /**
     * @return 'entry1_id'|'entry2_id'
     */
    public static function winnerSlot(int $sourceMatch): string
    {
        return $sourceMatch % 2 === 1 ? 'entry1_id' : 'entry2_id';
    }

    /**
     * @return array{0: int, 1: int}
     */
    public static function sourceMatchNumbers(int $destinationMatch): array
    {
        return [
            ($destinationMatch * 2) - 1,
            $destinationMatch * 2,
        ];
    }

    /**
     * Indica si la final quedaría con un solo participante: los cruces vacíos
     * de primera ronda cubren por completo una mitad de la llave y la otra
     * tiene al menos un participante. La ocupación de cada posición posterior
     * depende solo de la primera ronda, no de los resultados, así que se puede
     * saber al crear la llave.
     *
     * @param  list<int>  $emptyFirstRoundMatches
     */
    public static function finalHasSingleParticipant(int $bracketSize, array $emptyFirstRoundMatches): bool
    {
        $firstRoundMatches = self::matchCountForRound($bracketSize, 1);

        if ($firstRoundMatches < 2) {
            return false;
        }

        $empty = array_flip($emptyFirstRoundMatches);
        $half = intdiv($firstRoundMatches, 2);
        $isHalfEmpty = function (int $from, int $to) use ($empty): bool {
            for ($matchNumber = $from; $matchNumber <= $to; $matchNumber++) {
                if (! isset($empty[$matchNumber])) {
                    return false;
                }
            }

            return true;
        };

        return $isHalfEmpty(1, $half) xor $isHalfEmpty($half + 1, $firstRoundMatches);
    }

    /**
     * Partidos que la estructura de la llave prevé en la ronda indicada
     * (ronda 1 = bracketSize / 2). Devuelve 0 si la ronda no existe en esa
     * estructura.
     */
    public static function matchCountForRound(int $bracketSize, int $round): int
    {
        if ($round < 1 || $round > 30) {
            return 0;
        }

        $divisor = 2 ** $round;

        if ($bracketSize < $divisor || $bracketSize % $divisor !== 0) {
            return 0;
        }

        return intdiv($bracketSize, $divisor);
    }
}
