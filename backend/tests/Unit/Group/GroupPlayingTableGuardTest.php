<?php

namespace Tests\Unit\Group;

use App\Models\Group;
use App\Models\PlayingTable;
use App\Support\Group\GroupPlayingTableGuard;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Tests\TestCase;

/**
 * Mesa de destino de un traslado o de una falla (TABLES-3).
 */
class GroupPlayingTableGuardTest extends TestCase
{
    public function test_active_free_table_of_the_tournament_is_a_valid_target(): void
    {
        ['table' => $table, 'group' => $group] = $this->scenario();

        $this->assertSame($table->id, GroupPlayingTableGuard::ensureMoveTarget($table, (int) $table->tournament_id, $group->id, 'playing_table_id')->id);
    }

    public function test_table_assigned_to_the_moving_group_itself_is_not_a_conflict(): void
    {
        ['table' => $table, 'group' => $group] = $this->scenario();
        DB::table('groups')->where('id', $group->id)->update(['playing_table_id' => $table->id]);

        $this->assertSame($table->id, GroupPlayingTableGuard::ensureMoveTarget($table, (int) $table->tournament_id, $group->id, 'playing_table_id')->id);
    }

    public function test_invalid_targets_are_rejected_with_the_given_key(): void
    {
        ['table' => $table, 'group' => $group, 'other' => $other] = $this->scenario();
        $tournamentId = (int) $table->tournament_id;
        $foreign = PlayingTable::factory()->create(['number' => 5]);
        $inactive = PlayingTable::factory()->create(['tournament_id' => $tournamentId, 'number' => 6, 'active' => false]);

        $this->assertRejected(null, $tournamentId, $group->id, GroupPlayingTableGuard::TABLE_OTHER_TOURNAMENT_MESSAGE);
        $this->assertRejected($foreign, $tournamentId, $group->id, GroupPlayingTableGuard::TABLE_OTHER_TOURNAMENT_MESSAGE);
        $this->assertRejected($inactive, $tournamentId, $group->id, GroupPlayingTableGuard::TABLE_INACTIVE_MESSAGE);

        DB::table('groups')->where('id', $other->id)->update(['playing_table_id' => $table->id]);
        $this->assertRejected($table, $tournamentId, $group->id, GroupPlayingTableGuard::TABLE_ASSIGNED_TO_OTHER_GROUP_MESSAGE);
    }

    /**
     * @return array{table: PlayingTable, group: Group, other: Group}
     */
    private function scenario(): array
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();

        return [
            'table' => PlayingTable::factory()->create(['tournament_id' => $competition->tournament_id, 'number' => 1]),
            'group' => $context->createGroup($competition, 'Grupo A'),
            'other' => $context->createGroup($competition, 'Grupo B'),
        ];
    }

    private function assertRejected(?PlayingTable $target, int $tournamentId, int $groupId, string $message): void
    {
        try {
            GroupPlayingTableGuard::ensureMoveTarget($target, $tournamentId, $groupId, 'target_playing_table_id');
            $this->fail('Se esperaba un rechazo.');
        } catch (ValidationException $exception) {
            $this->assertSame(['target_playing_table_id' => [$message]], $exception->errors());
        }
    }
}
