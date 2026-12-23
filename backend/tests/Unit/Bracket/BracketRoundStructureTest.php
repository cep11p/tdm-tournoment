<?php

namespace Tests\Unit\Bracket;

use App\Models\BracketEmptyMatch;
use App\Models\Game;
use App\Support\Bracket\BracketRoundStructure;
use Illuminate\Support\Collection;
use Illuminate\Validation\ValidationException;
use Tests\TestCase;

class BracketRoundStructureTest extends TestCase
{
    public function test_complete_round_maps_every_position_to_its_match(): void
    {
        $structure = BracketRoundStructure::resolve(8, 1, $this->games([4, 2, 1, 3]), collect(), 'partido');

        $this->assertSame(4, $structure->matchCount());
        $this->assertFalse($structure->hasEmptyMatches());
        $this->assertSame([], $structure->emptyMatchNumbers());
        $this->assertSame([1, 2, 3, 4], $structure->matches()->keys()->all());
        $this->assertSame([1, 2, 3, 4], $structure->positions()->keys()->all());
    }

    public function test_empty_matches_cover_their_positions_without_compacting(): void
    {
        $structure = BracketRoundStructure::resolve(8, 1, $this->games([2, 3]), $this->empties([4, 1]), 'partido');

        $this->assertSame(4, $structure->matchCount());
        $this->assertTrue($structure->hasEmptyMatches());
        $this->assertSame([1, 4], $structure->emptyMatchNumbers());
        $this->assertTrue($structure->isEmptyMatch(1));
        $this->assertFalse($structure->isEmptyMatch(2));
        $this->assertSame([2, 3], $structure->matches()->keys()->all());
        $this->assertInstanceOf(BracketEmptyMatch::class, $structure->positions()->get(4));
        $this->assertInstanceOf(Game::class, $structure->positions()->get(3));
    }

    public function test_rejects_a_position_without_any_record(): void
    {
        $this->assertRejected(
            fn () => BracketRoundStructure::resolve(8, 1, $this->games([2, 3]), $this->empties([1]), 'partido'),
            'Falta el partido 4 de la ronda actual del cuadro eliminatorio.',
        );
    }

    public function test_rejects_a_position_with_a_match_and_an_empty_record(): void
    {
        $this->assertRejected(
            fn () => BracketRoundStructure::resolve(4, 1, $this->games([1, 2]), $this->empties([2]), 'enfrentamiento'),
            'El enfrentamiento 2 de la ronda actual también figura como cruce vacío en el cuadro eliminatorio.',
        );
    }

    public function test_rejects_duplicated_matches(): void
    {
        $this->assertRejected(
            fn () => BracketRoundStructure::resolve(4, 1, $this->games([1, 1, 2]), collect(), 'partido'),
            'La numeración de la ronda actual es inconsistente con la estructura del cuadro eliminatorio (partido 1).',
        );
    }

    public function test_rejects_duplicated_empty_records(): void
    {
        $this->assertRejected(
            fn () => BracketRoundStructure::resolve(8, 1, $this->games([2, 3]), $this->empties([1, 1, 4]), 'partido'),
            'La numeración de la ronda actual es inconsistente con la estructura del cuadro eliminatorio (cruce vacío 1).',
        );
    }

    public function test_rejects_numbers_outside_the_round(): void
    {
        $this->assertRejected(
            fn () => BracketRoundStructure::resolve(4, 1, $this->games([1, 2, 3]), collect(), 'partido'),
            'La numeración de la ronda actual es inconsistente con la estructura del cuadro eliminatorio (partido 3).',
        );

        $this->assertRejected(
            fn () => BracketRoundStructure::resolve(4, 1, $this->games([1]), $this->empties([0]), 'partido'),
            'La numeración de la ronda actual es inconsistente con la estructura del cuadro eliminatorio (cruce vacío 0).',
        );
    }

    public function test_rejects_rounds_that_do_not_exist_in_the_structure(): void
    {
        foreach ([[8, 0], [8, 4], [4, 3]] as [$bracketSize, $round]) {
            $this->assertRejected(
                fn () => BracketRoundStructure::resolve($bracketSize, $round, $this->games([1]), collect(), 'partido'),
                'La ronda actual no corresponde a la estructura del cuadro eliminatorio.',
            );
        }
    }

    /**
     * @param  list<int>  $numbers
     * @return Collection<int, Game>
     */
    private function games(array $numbers): Collection
    {
        return collect($numbers)->map(fn (int $number): Game => (new Game)->forceFill(['bracket_match' => $number]));
    }

    /**
     * @param  list<int>  $numbers
     * @return Collection<int, BracketEmptyMatch>
     */
    private function empties(array $numbers): Collection
    {
        return collect($numbers)->map(
            fn (int $number): BracketEmptyMatch => (new BracketEmptyMatch)->forceFill(['bracket_round' => 1, 'bracket_match' => $number]),
        );
    }

    private function assertRejected(callable $resolve, string $message): void
    {
        try {
            $resolve();
            $this->fail('Se esperaba una ValidationException.');
        } catch (ValidationException $exception) {
            $this->assertSame([$message], $exception->errors()['bracket']);
        }
    }
}
