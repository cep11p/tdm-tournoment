<?php

namespace Tests\Unit\Group;

use App\Support\Group\GroupSheetNumbering;
use InvalidArgumentException;
use PHPUnit\Framework\TestCase;

class GroupSheetNumberingTest extends TestCase
{
    public function test_assigns_consecutive_sheet_numbers_by_sheet_position_asc(): void
    {
        $this->assertSame(
            [
                90 => 1,
                12 => 2,
                35 => 3,
                28 => 4,
            ],
            GroupSheetNumbering::forPositions([
                90 => 1,
                12 => 2,
                35 => 3,
                28 => 4,
            ]),
        );
    }

    public function test_numbering_is_independent_of_input_order_and_compacts_holes(): void
    {
        $expected = [
            12 => 1,
            35 => 2,
            28 => 3,
        ];

        $this->assertSame(
            $expected,
            GroupSheetNumbering::forPositions([
                28 => 5,
                12 => 2,
                35 => 4,
            ]),
        );
        $this->assertSame(
            $expected,
            GroupSheetNumbering::forPositions([
                12 => 2,
                35 => 4,
                28 => 5,
            ]),
        );
    }

    public function test_empty_positions_return_empty_map(): void
    {
        $this->assertSame([], GroupSheetNumbering::forPositions([]));
    }

    public function test_rejects_duplicate_sheet_positions(): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('Las posiciones de planilla no pueden repetirse dentro del grupo.');

        GroupSheetNumbering::forPositions([
            12 => 1,
            28 => 1,
        ]);
    }

    public function test_rejects_non_positive_sheet_positions(): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('La posición de planilla debe ser un entero mayor o igual a 1.');

        GroupSheetNumbering::forPositions([
            12 => 0,
            28 => 2,
        ]);
    }
}
