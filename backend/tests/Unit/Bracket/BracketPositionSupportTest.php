<?php

namespace Tests\Unit\Bracket;

use App\Support\Bracket\BracketPositionSupport;
use Tests\TestCase;

class BracketPositionSupportTest extends TestCase
{
    public function test_source_match_numbers_for_destination_one(): void
    {
        $this->assertSame([1, 2], BracketPositionSupport::sourceMatchNumbers(1));
    }

    public function test_source_match_numbers_for_destination_two(): void
    {
        $this->assertSame([3, 4], BracketPositionSupport::sourceMatchNumbers(2));
    }

    public function test_source_match_numbers_for_destination_three(): void
    {
        $this->assertSame([5, 6], BracketPositionSupport::sourceMatchNumbers(3));
    }

    public function test_match_count_for_round_follows_bracket_size(): void
    {
        $this->assertSame(1, BracketPositionSupport::matchCountForRound(2, 1));
        $this->assertSame(4, BracketPositionSupport::matchCountForRound(8, 1));
        $this->assertSame(2, BracketPositionSupport::matchCountForRound(8, 2));
        $this->assertSame(1, BracketPositionSupport::matchCountForRound(8, 3));
        $this->assertSame(32, BracketPositionSupport::matchCountForRound(64, 1));
        $this->assertSame(1, BracketPositionSupport::matchCountForRound(64, 6));
    }

    public function test_match_count_for_round_is_zero_outside_the_structure(): void
    {
        $this->assertSame(0, BracketPositionSupport::matchCountForRound(8, 0));
        $this->assertSame(0, BracketPositionSupport::matchCountForRound(8, 4));
        $this->assertSame(0, BracketPositionSupport::matchCountForRound(4, -1));
        $this->assertSame(0, BracketPositionSupport::matchCountForRound(0, 1));
    }

    public function test_source_and_destination_are_inverses(): void
    {
        foreach ([1, 2, 3, 4, 8, 16] as $destination) {
            [$source1, $source2] = BracketPositionSupport::sourceMatchNumbers($destination);

            $this->assertSame($destination, BracketPositionSupport::destinationMatchNumber($source1));
            $this->assertSame($destination, BracketPositionSupport::destinationMatchNumber($source2));
            $this->assertSame('entry1_id', BracketPositionSupport::winnerSlot($source1));
            $this->assertSame('entry2_id', BracketPositionSupport::winnerSlot($source2));
        }
    }
}
