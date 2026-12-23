<?php

namespace App\Support\Bracket;

use App\Models\BracketEmptyMatch;
use App\Models\Game;
use App\Models\TeamTie;
use Illuminate\Support\Collection;
use Illuminate\Validation\ValidationException;

/**
 * Mapa estructural de una ronda generada de la llave principal.
 *
 * La cantidad de posiciones sale de `bracket_size`, no de los registros
 * encontrados. Cada posición 1..N tiene exactamente un partido (o
 * enfrentamiento) o un cruce vacío. Se rechaza una posición sin registro, con
 * ambos, repetida o fuera de rango, y una ronda que la estructura no prevé. La
 * ausencia de un registro nunca se interpreta como cruce vacío.
 */
final class BracketRoundStructure
{
    /**
     * @param  Collection<int, Game|TeamTie|BracketEmptyMatch>  $positions
     */
    private function __construct(
        public readonly int $round,
        private readonly Collection $positions,
    ) {}

    /**
     * @template TMatch of Game|TeamTie
     *
     * @param  Collection<int, TMatch>  $matches  Partidos o enfrentamientos de la ronda.
     * @param  Collection<int, BracketEmptyMatch>  $emptyMatches  Cruces vacíos de la ronda.
     * @param  string  $matchNoun  "partido" o "enfrentamiento", para los mensajes.
     */
    public static function resolve(
        int $bracketSize,
        int $round,
        Collection $matches,
        Collection $emptyMatches,
        string $matchNoun,
    ): self {
        $expectedMatchCount = BracketPositionSupport::matchCountForRound($bracketSize, $round);

        if ($expectedMatchCount === 0) {
            throw ValidationException::withMessages([
                'bracket' => ['La ronda actual no corresponde a la estructura del cuadro eliminatorio.'],
            ]);
        }

        $matchesByNumber = self::indexByNumber($matches, $expectedMatchCount, $matchNoun);
        $emptyByNumber = self::indexByNumber($emptyMatches, $expectedMatchCount, 'cruce vacío');
        $positions = collect();

        for ($matchNumber = 1; $matchNumber <= $expectedMatchCount; $matchNumber++) {
            $match = $matchesByNumber->get($matchNumber);
            $empty = $emptyByNumber->get($matchNumber);

            if ($match !== null && $empty !== null) {
                throw ValidationException::withMessages([
                    'bracket' => [
                        sprintf(
                            'El %s %d de la ronda actual también figura como cruce vacío en el cuadro eliminatorio.',
                            $matchNoun,
                            $matchNumber,
                        ),
                    ],
                ]);
            }

            if ($match === null && $empty === null) {
                throw ValidationException::withMessages([
                    'bracket' => [
                        sprintf(
                            'Falta el %s %d de la ronda actual del cuadro eliminatorio.',
                            $matchNoun,
                            $matchNumber,
                        ),
                    ],
                ]);
            }

            $positions->put($matchNumber, $match ?? $empty);
        }

        return new self($round, $positions);
    }

    public function matchCount(): int
    {
        return $this->positions->count();
    }

    public function hasEmptyMatches(): bool
    {
        return $this->positions->contains(
            fn (Game|TeamTie|BracketEmptyMatch $position): bool => $position instanceof BracketEmptyMatch,
        );
    }

    public function isEmptyMatch(int $matchNumber): bool
    {
        return $this->positions->get($matchNumber) instanceof BracketEmptyMatch;
    }

    /**
     * @return list<int>
     */
    public function emptyMatchNumbers(): array
    {
        return $this->positions
            ->filter(fn (Game|TeamTie|BracketEmptyMatch $position): bool => $position instanceof BracketEmptyMatch)
            ->keys()
            ->map(fn ($matchNumber): int => (int) $matchNumber)
            ->values()
            ->all();
    }

    /**
     * Partidos o enfrentamientos de la ronda indexados por número, sin los
     * cruces vacíos.
     *
     * @return Collection<int, Game|TeamTie>
     */
    public function matches(): Collection
    {
        return $this->positions->reject(
            fn (Game|TeamTie|BracketEmptyMatch $position): bool => $position instanceof BracketEmptyMatch,
        );
    }

    /**
     * Todas las posiciones de la ronda, del 1 al esperado.
     *
     * @return Collection<int, Game|TeamTie|BracketEmptyMatch>
     */
    public function positions(): Collection
    {
        return $this->positions;
    }

    /**
     * @template TRecord of Game|TeamTie|BracketEmptyMatch
     *
     * @param  Collection<int, TRecord>  $records
     * @return Collection<int, TRecord>
     */
    private static function indexByNumber(Collection $records, int $expectedMatchCount, string $noun): Collection
    {
        $byNumber = collect();

        foreach ($records as $record) {
            $matchNumber = (int) $record->bracket_match;

            if ($matchNumber < 1 || $matchNumber > $expectedMatchCount || $byNumber->has($matchNumber)) {
                throw ValidationException::withMessages([
                    'bracket' => [
                        sprintf(
                            'La numeración de la ronda actual es inconsistente con la estructura del cuadro eliminatorio (%s %d).',
                            $noun,
                            $matchNumber,
                        ),
                    ],
                ]);
            }

            $byNumber->put($matchNumber, $record);
        }

        return $byNumber;
    }
}
