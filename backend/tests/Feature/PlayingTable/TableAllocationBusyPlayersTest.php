<?php

namespace Tests\Feature\PlayingTable;

use App\Actions\PlayingTable\ReconcileTournamentTableAllocationAction;
use App\Enums\AuditAction;
use App\Enums\TableAllocationTrigger;
use App\Models\Competition;
use App\Models\Group;
use App\Models\Player;
use App\Models\PlayingTable;
use App\Models\Tournament;
use App\Support\PlayingTable\TableAllocationSnapshot;
use Spatie\Activitylog\Models\Activity;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\GroupPlayingTableTestSetup;
use Tests\Support\TableAllocationTestHelpers;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

/**
 * Jugadores ocupados, adelantamiento y conflictos sobrevenidos
 * (TABLES-3, etapa 4, reglas 16 a 19).
 */
class TableAllocationBusyPlayersTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;
    use GroupPlayingTableTestSetup;
    use TableAllocationTestHelpers;

    private TournamentTestContext $context;

    private Tournament $tournament;

    private Competition $singles;

    private Competition $doubles;

    /** @var array<int, Player> */
    private array $players;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
        $this->context = $this->tournamentContext();
        $this->singles = $this->context->createCompetition();
        $this->tournament = $this->singles->tournament;
        $this->doubles = $this->competitionIn($this->context, $this->tournament, doubles: true);
        $this->players = $this->context->createPlayers(14);
    }

    public function test_singles_player_with_a_table_blocks_the_doubles_group(): void
    {
        [$tableOne, $tableTwo] = $this->tables(2);
        $singles = $this->singlesGroup([0, 1], 'Grupo S');
        $doubles = $this->doublesGroup([[0, 2], [3, 4]], 'Grupo D');

        $this->checkInEveryone($this->context, $this->singles);
        $this->checkInEveryone($this->context, $this->doubles);

        $this->assertSame($tableOne->id, (int) $singles->fresh()->playing_table_id);
        $this->assertNull($doubles->fresh()->playing_table_id, 'Mesa 2 libre, pero Jugador1 está ocupado.');
        $this->assertNotNull($doubles->fresh()->table_queued_at);

        $snapshot = TableAllocationSnapshot::forTournament($this->tournament);
        $this->assertSame('blocked', $snapshot->state($doubles->id));
        $this->assertSame([[
            'player_id' => $this->players[0]->id,
            'display_name' => 'Jugador1 Test',
            'busy_in' => [
                'group_id' => $singles->id,
                'group_name' => 'Grupo S',
                'competition_name' => 'Singles Test',
                'playing_table' => ['id' => $tableOne->id, 'number' => 1, 'display_name' => 'Mesa 1'],
            ],
        ]], $snapshot->busyPlayers($doubles->id));

        $this->finishGroupGames($this->context, $singles);

        $this->assertSame($tableOne->id, (int) $doubles->fresh()->playing_table_id);
        $this->assertNull($tableTwo->fresh()->reservingGroup);
    }

    public function test_doubles_player_with_a_table_blocks_the_singles_group(): void
    {
        $this->tables(2);
        $doubles = $this->doublesGroup([[0, 2], [3, 4]], 'Grupo D');
        $singles = $this->singlesGroup([0, 1], 'Grupo S');

        $this->checkInEveryone($this->context, $this->doubles);
        $this->checkInEveryone($this->context, $this->singles);

        $this->assertNotNull($doubles->fresh()->playing_table_id);
        $this->assertNull($singles->fresh()->playing_table_id);
        $this->assertSame('blocked', TableAllocationSnapshot::forTournament($this->tournament)->state($singles->id));

        $this->finishGroupGames($this->context, $doubles);

        $this->assertNotNull($singles->fresh()->playing_table_id);
    }

    public function test_a_single_busy_member_blocks_the_pair(): void
    {
        $this->tables(2);
        $singles = $this->singlesGroup([2, 5], 'Grupo S');
        $doubles = $this->doublesGroup([[0, 2], [3, 4]], 'Grupo D');

        $this->checkInEveryone($this->context, $this->singles);
        $this->checkInEveryone($this->context, $this->doubles);

        $this->assertNotNull($singles->fresh()->playing_table_id);
        $this->assertNull($doubles->fresh()->playing_table_id);
        $this->assertSame(
            [$this->players[2]->id],
            array_column(TableAllocationSnapshot::forTournament($this->tournament)->busyPlayers($doubles->id), 'player_id'),
        );
    }

    public function test_open_games_in_a_group_without_table_do_not_block(): void
    {
        [$table] = $this->tables(1);
        $other = $this->singlesGroup([6, 7], 'Grupo X');
        $this->checkInEveryone($this->context, $this->singles);
        $this->assertSame($table->id, (int) $other->fresh()->playing_table_id);

        $this->travel(1)->seconds();
        $singles = $this->singlesGroup([0, 1], 'Grupo S');
        $this->checkInEveryone($this->context, $this->singles);
        $this->travel(1)->seconds();
        $doubles = $this->doublesGroup([[0, 2], [3, 4]], 'Grupo D');
        $this->checkInEveryone($this->context, $this->doubles);

        $snapshot = TableAllocationSnapshot::forTournament($this->tournament);
        $this->assertSame('waiting', $snapshot->state($singles->id));
        $this->assertSame('waiting', $snapshot->state($doubles->id), 'Grupo S espera mesa: no ocupa a Jugador1.');
        $this->assertSame([], $snapshot->busyPlayers($doubles->id));

        $this->finishGroupGames($this->context, $other);

        $this->assertSame($table->id, (int) $singles->fresh()->playing_table_id);
        $this->assertSame('blocked', TableAllocationSnapshot::forTournament($this->tournament)->state($doubles->id));
    }

    public function test_blocked_group_is_overtaken_and_keeps_its_fifo_priority(): void
    {
        [$tableOne] = $this->tables(1);
        $singles = $this->singlesGroup([0, 1], 'Grupo S');
        $this->checkInEveryone($this->context, $this->singles);
        $this->assertSame($tableOne->id, (int) $singles->fresh()->playing_table_id);

        $this->travel(1)->seconds();
        $blocked = $this->doublesGroup([[0, 2], [3, 4]], 'Grupo D');
        $this->checkInEveryone($this->context, $this->doubles);
        $queuedAt = $blocked->fresh()->table_queued_at;

        $this->travel(1)->seconds();
        $overtaking = $this->doublesGroup([[5, 6], [7, 8]], 'Grupo E');
        $this->checkInEveryone($this->context, $this->doubles);
        $this->travel(1)->seconds();
        $later = $this->doublesGroup([[10, 11], [12, 13]], 'Grupo F');

        $snapshot = TableAllocationSnapshot::forTournament($this->tournament);
        $this->assertSame(
            [[1, $blocked->id, 'blocked'], [2, $overtaking->id, 'waiting']],
            array_map(fn (array $item): array => [$item['position'], $item['group_id'], $item['state']], $snapshot->queue()),
        );

        $tableTwo = $this->createTableViaApi(2);

        $this->assertSame($tableTwo, (int) $overtaking->fresh()->playing_table_id);
        $this->assertNull($blocked->fresh()->playing_table_id);
        $this->assertEquals($queuedAt, $blocked->fresh()->table_queued_at);

        $activity = $this->latestActivity(AuditAction::GROUP_PLAYING_TABLE_ASSIGNED);
        $this->assertSame($overtaking->id, $activity->subject_id);
        $this->assertSame(2, data_get($activity->properties, 'summary.queue_position'));
        $this->assertSame([[
            'group_id' => $blocked->id,
            'group_name' => 'Grupo D',
            'busy_player_ids' => [$this->players[0]->id],
        ]], data_get($activity->properties, 'summary.skipped_groups'));

        // El grupo F, que entra después, no adelanta a D cuando D se desbloquea.
        $this->checkInEveryone($this->context, $this->doubles);
        $this->assertNotNull($later->fresh()->table_queued_at);
        $this->finishGroupGames($this->context, $singles);

        $this->assertSame($tableOne->id, (int) $blocked->fresh()->playing_table_id);
        $this->assertNull($later->fresh()->playing_table_id);
        $this->assertSame([], data_get($this->latestActivity(AuditAction::GROUP_PLAYING_TABLE_ASSIGNED)->properties, 'summary.skipped_groups'));
    }

    public function test_player_is_released_when_finishing_their_games_while_the_group_keeps_playing(): void
    {
        $this->tables(2);
        $singles = $this->singlesGroup([0, 1, 5], 'Grupo S');
        $this->checkInEveryone($this->context, $this->singles);
        $doubles = $this->doublesGroup([[0, 2], [3, 4]], 'Grupo D');
        $this->checkInEveryone($this->context, $this->doubles);
        $this->assertNull($doubles->fresh()->playing_table_id);

        $this->finishGroupGames($this->context, $singles, $this->players[0]);

        $this->assertNotNull($singles->fresh()->playing_table_id, 'Grupo S sigue jugando (Jugador2 vs Jugador6).');
        $this->assertNotNull($doubles->fresh()->playing_table_id, 'Jugador1 quedó libre.');
    }

    public function test_two_free_tables_go_only_to_the_first_of_two_groups_sharing_a_player(): void
    {
        $this->tables(2);
        $this->tournament->forceFill(['table_assignment_paused_at' => now()])->save();
        $singles = $this->singlesGroup([0, 1], 'Grupo S');
        $this->checkInEveryone($this->context, $this->singles);
        $this->travel(1)->seconds();
        $doubles = $this->doublesGroup([[0, 2], [3, 4]], 'Grupo D');
        $this->checkInEveryone($this->context, $this->doubles);

        $this->tournament->forceFill(['table_assignment_paused_at' => null])->save();
        $outcome = app(ReconcileTournamentTableAllocationAction::class)($this->tournament, TableAllocationTrigger::Resume);

        $this->assertSame([$singles->id], $outcome['assigned']);
        $this->assertNull($doubles->fresh()->playing_table_id);
        $this->assertSame('blocked', TableAllocationSnapshot::forTournament($this->tournament)->state($doubles->id));
    }

    public function test_late_conflict_between_two_playing_groups_is_reported_without_moving_them(): void
    {
        [$tableOne, $tableTwo] = $this->tables(2);
        $singles = $this->singlesGroup([0, 1], 'Grupo S');
        $doubles = $this->doublesGroup([[2, 3], [4, 5]], 'Grupo D');
        $this->checkInEveryone($this->context, $this->singles);
        $this->checkInEveryone($this->context, $this->doubles);
        $this->assertSame($tableOne->id, (int) $singles->fresh()->playing_table_id);
        $this->assertSame($tableTwo->id, (int) $doubles->fresh()->playing_table_id);
        $activities = Activity::query()->count();

        $latePair = $this->context->registerPair($this->doubles, $this->players[0], $this->players[6]);
        $this->context->assignEntryToGroupViaApi($doubles, $latePair)->assertCreated();

        $this->assertSame($tableOne->id, (int) $singles->fresh()->playing_table_id);
        $this->assertSame($tableTwo->id, (int) $doubles->fresh()->playing_table_id);
        $this->assertSame(0, Activity::query()
            ->where('id', '>', $activities)
            ->whereIn('description', [AuditAction::GROUP_PLAYING_TABLE_ASSIGNED->value, AuditAction::GROUP_PLAYING_TABLE_RELEASED->value])
            ->count());

        $snapshot = TableAllocationSnapshot::forTournament($this->tournament);
        $warning = [
            'code' => 'player_conflict',
            'player_id' => $this->players[0]->id,
            'display_name' => 'Jugador1 Test',
            'group_ids' => [$singles->id, $doubles->id],
        ];
        $this->assertSame([$warning], $snapshot->warnings());
        $this->assertSame([$warning], $snapshot->warningsFor($singles->id));
        $this->assertSame('playing', $snapshot->state($singles->id));
        $this->assertSame('playing', $snapshot->state($doubles->id));
        $this->assertSame([], $snapshot->busyPlayers($doubles->id));
    }

    public function test_reconciling_with_blocked_groups_is_idempotent(): void
    {
        $this->tables(2);
        $singles = $this->singlesGroup([0, 1], 'Grupo S');
        $doubles = $this->doublesGroup([[0, 2], [3, 4]], 'Grupo D');
        $this->checkInEveryone($this->context, $this->singles);
        $this->checkInEveryone($this->context, $this->doubles);

        $snapshot = fn (): string => json_encode(Group::query()->orderBy('id')->get()
            ->map(fn (Group $group): array => $group->only(['id', 'playing_table_id', 'table_queued_at', 'table_assigned_at', 'updated_at']))
            ->all());
        $before = $snapshot();
        $activities = Activity::query()->count();

        $this->travel(1)->minutes();
        $reconcile = app(ReconcileTournamentTableAllocationAction::class);

        $this->assertSame(['assigned' => [], 'released' => []], $reconcile($this->tournament));
        $this->assertSame(['assigned' => [], 'released' => []], $reconcile($this->tournament));
        $this->assertSame($before, $snapshot());
        $this->assertSame($activities, Activity::query()->count());
        $this->assertNotNull($singles->fresh()->playing_table_id);
        $this->assertSame('blocked', TableAllocationSnapshot::forTournament($this->tournament)->state($doubles->id));
    }

    /**
     * @return list<PlayingTable>
     */
    private function tables(int $count): array
    {
        $tables = [];

        for ($number = 1; $number <= $count; $number++) {
            $tables[] = $this->createTable($this->tournament->id, $number);
        }

        return $tables;
    }

    private function createTableViaApi(int $number): int
    {
        return (int) $this->postJson("/api/v1/tournaments/{$this->tournament->id}/playing-tables", ['number' => $number])
            ->assertCreated()
            ->json('data.id');
    }

    /**
     * @param  list<int>  $indexes
     */
    private function singlesGroup(array $indexes, string $name): Group
    {
        return $this->singlesGroupOf(
            $this->context,
            $this->singles,
            array_map(fn (int $index): Player => $this->players[$index], $indexes),
            $name,
        );
    }

    /**
     * @param  list<array{int, int}>  $pairs
     */
    private function doublesGroup(array $pairs, string $name): Group
    {
        return $this->doublesGroupOf(
            $this->context,
            $this->doubles,
            array_map(fn (array $pair): array => [$this->players[$pair[0]], $this->players[$pair[1]]], $pairs),
            $name,
        );
    }
}
