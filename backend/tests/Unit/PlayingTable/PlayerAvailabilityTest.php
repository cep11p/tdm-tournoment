<?php

namespace Tests\Unit\PlayingTable;

use App\Support\PlayingTable\PlayerAvailability;
use PHPUnit\Framework\TestCase;

class PlayerAvailabilityTest extends TestCase
{
    public function test_players_of_a_playing_group_are_busy_for_other_groups_only(): void
    {
        $availability = new PlayerAvailability;
        $availability->occupy(10, [1, 2]);

        $this->assertSame([1], $availability->busyPlayerIds([1, 3]));
        $this->assertSame([], $availability->busyPlayerIds([1, 2], exceptGroupId: 10));
        $this->assertSame([10], $availability->busyGroupIds(2));
        $this->assertSame([], $availability->busyGroupIds(3));
    }

    public function test_occupying_during_a_pass_blocks_later_groups(): void
    {
        $availability = new PlayerAvailability;

        $this->assertSame([], $availability->busyPlayerIds([5, 6]));

        $availability->occupy(20, [5, 7]);

        $this->assertSame([5], $availability->busyPlayerIds([6, 5]));
    }

    public function test_player_in_two_playing_groups_is_a_conflict(): void
    {
        $availability = new PlayerAvailability;
        $availability->occupy(30, [1, 2]);
        $availability->occupy(12, [2, 3]);
        $availability->occupy(40, [4]);

        $this->assertSame([['player_id' => 2, 'group_ids' => [12, 30]]], $availability->conflicts());
        $this->assertSame([30], $availability->busyGroupIds(2, exceptGroupId: 12));
    }

    public function test_no_conflicts_without_shared_players(): void
    {
        $availability = new PlayerAvailability;
        $availability->occupy(1, [1]);
        $availability->occupy(2, [2]);

        $this->assertSame([], $availability->conflicts());
    }
}
