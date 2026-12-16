<?php

namespace Tests\Feature\PlayingTable;

use App\Actions\Group\GrantGroupCheckInExceptionAction;
use App\Actions\Group\MoveGroupPlayingTableAction;
use App\Actions\Group\RevokeGroupCheckInExceptionAction;
use App\Actions\PlayingTable\PauseTableAllocationAction;
use App\Actions\PlayingTable\RecalculateTableAllocationAction;
use App\Actions\PlayingTable\ReconcileTournamentTableAllocationAction;
use App\Actions\PlayingTable\ReportPlayingTableFailureAction;
use App\Actions\PlayingTable\ResumeTableAllocationAction;
use App\Enums\AuditAction;
use App\Enums\GameStatus;
use App\Enums\TableAllocationTrigger;
use App\Models\CompetitionEntryMember;
use App\Models\Game;
use App\Models\Group;
use App\Models\PlayingTable;
use App\Support\Group\GroupPlayingTableGuard;
use App\Support\PlayingTable\TableAllocation;
use App\Support\PlayingTable\TableAllocationScheduler;
use Illuminate\Database\Events\TransactionBeginning;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\ValidationException;
use Spatie\Activitylog\Models\Activity;
use stdClass;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\TestCase;

/**
 * TABLES-3 en standby: el motor no corre y el ciclo deportivo sigue.
 */
class TableAllocationStandbyTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    public function test_phpunit_keeps_table_allocation_enabled(): void
    {
        $this->assertTrue(config('tdm.table_allocation_enabled'));
        $this->assertTrue(TableAllocation::enabled());
    }

    public function test_disabled_scheduler_does_not_register_callbacks_or_call_the_reconciler(): void
    {
        $this->disableAllocation();
        Log::spy();

        TableAllocationScheduler::afterCommit(1);
        $this->assertSame(0, $this->pendingAfterCommitCallbacks());
        $this->assertFalse($this->app->resolved(ReconcileTournamentTableAllocationAction::class));

        DB::beginTransaction();
        TableAllocationScheduler::afterCommit(1, TableAllocationTrigger::Manual);
        $this->assertSame(0, $this->pendingAfterCommitCallbacks());
        DB::rollBack();

        $queries = [];
        DB::listen(static function (object $query) use (&$queries): void {
            $queries[] = $query->sql;
        });

        $this->assertSame(
            ['assigned' => [], 'released' => []],
            TableAllocationScheduler::run(1),
        );
        $this->assertSame(
            ['assigned' => [], 'released' => []],
            TableAllocationScheduler::runOrFail(1, TableAllocationTrigger::ManualRecalculation),
        );
        $this->assertSame([], $queries);
        $this->assertFalse($this->app->resolved(ReconcileTournamentTableAllocationAction::class));
        Log::shouldNotHaveReceived('error');
    }

    public function test_enabled_scheduler_registers_the_callback_and_calls_the_reconciler_on_commit(): void
    {
        config(['tdm.table_allocation_enabled' => true]);
        $counter = $this->trackReconciler();

        DB::beginTransaction();
        TableAllocationScheduler::afterCommit(7, TableAllocationTrigger::Automatic);
        $this->assertSame(1, $this->pendingAfterCommitCallbacks());
        $this->assertSame(0, $counter->calls);
        DB::commit();

        $this->assertSame(1, $counter->calls);
    }

    public function test_disabled_reconciler_does_not_open_a_transaction_or_change_the_queue(): void
    {
        $this->disableAllocation();
        ['group' => $group, 'queued_at' => $queuedAt] = $this->queuedGroupWithoutTable();

        $queries = [];
        $transactions = 0;
        DB::listen(static function (object $query) use (&$queries): void {
            $queries[] = $query->sql;
        });
        Event::listen(TransactionBeginning::class, static function () use (&$transactions): void {
            $transactions++;
        });

        $outcome = app(ReconcileTournamentTableAllocationAction::class)(
            (int) $group->competition->tournament_id,
            TableAllocationTrigger::Automatic,
        );

        $this->assertSame(['assigned' => [], 'released' => []], $outcome);
        $this->assertSame([], $queries);
        $this->assertSame(0, $transactions);
        $this->assertNull($group->fresh()->playing_table_id);
        $this->assertSame($queuedAt, $group->fresh()->table_queued_at->toDateTimeString());
    }

    public function test_disabled_reconcile_locked_does_not_query_or_lock(): void
    {
        $this->disableAllocation();
        ['group' => $group, 'queued_at' => $queuedAt] = $this->queuedGroupWithoutTable();
        $tournament = $group->competition->tournament;

        DB::transaction(function () use ($group, $queuedAt, $tournament): void {
            $queries = [];
            DB::listen(static function (object $query) use (&$queries): void {
                $queries[] = $query->sql;
            });

            $outcome = app(ReconcileTournamentTableAllocationAction::class)
                ->reconcileLocked($tournament, TableAllocationTrigger::Resume);

            $this->assertSame(['assigned' => [], 'released' => []], $outcome);
            $this->assertSame([], $queries);
            $this->assertSame($queuedAt, $group->fresh()->table_queued_at->toDateTimeString());
            $this->assertNull($group->fresh()->playing_table_id);
        });
    }

    public function test_disabled_admin_operations_are_rejected_and_do_not_change_data(): void
    {
        $this->disableAllocation();
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(2);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players);
        $context->generateRoundRobin($group)->assertCreated();
        $tournament = $competition->tournament;
        $table = PlayingTable::factory()->create([
            'tournament_id' => $tournament->id,
            'number' => 1,
            'sort_order' => 1,
        ]);
        $other = PlayingTable::factory()->create([
            'tournament_id' => $tournament->id,
            'number' => 2,
            'sort_order' => 2,
        ]);
        $queuedAt = now()->subDay()->startOfSecond();
        $group->forceFill(['table_queued_at' => $queuedAt])->save();
        $audits = Activity::query()->count();

        $this->assertAllocationRejected(fn () => app(PauseTableAllocationAction::class)($tournament));
        $this->assertAllocationRejected(fn () => app(RecalculateTableAllocationAction::class)($tournament));
        $this->assertAllocationRejected(fn () => app(GrantGroupCheckInExceptionAction::class)($group));

        $group->refresh();
        $this->assertNull($tournament->fresh()->table_assignment_paused_at);
        $this->assertNull($group->check_in_exception_at);
        $this->assertNull($group->playing_table_id);
        $this->assertSame($queuedAt->toDateTimeString(), $group->table_queued_at->toDateTimeString());

        $pausedAt = now()->subHour()->startOfSecond();
        $exceptionAt = now()->subHour()->startOfSecond();
        $group->forceFill([
            'playing_table_id' => $table->id,
            'table_assigned_at' => $pausedAt,
            'check_in_exception_at' => $exceptionAt,
        ])->save();
        $tournament->forceFill(['table_assignment_paused_at' => $pausedAt])->save();

        $this->assertAllocationRejected(fn () => app(ResumeTableAllocationAction::class)($tournament));
        $this->assertAllocationRejected(fn () => app(RevokeGroupCheckInExceptionAction::class)($group));
        $this->assertAllocationRejected(fn () => app(MoveGroupPlayingTableAction::class)($group, (int) $other->id));
        $this->assertAllocationRejected(fn () => app(ReportPlayingTableFailureAction::class)($tournament, $table));

        $group->refresh();
        $tournament->refresh();
        $this->assertSame($pausedAt->toDateTimeString(), $tournament->table_assignment_paused_at->toDateTimeString());
        $this->assertSame($exceptionAt->toDateTimeString(), $group->check_in_exception_at->toDateTimeString());
        $this->assertSame($table->id, (int) $group->playing_table_id);
        $this->assertTrue($table->fresh()->active);
        $this->assertSame($audits, Activity::query()->count());
    }

    public function test_disabled_module_runs_the_sports_cycle_without_starting_the_engine(): void
    {
        $this->disableAllocation();
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $context->registerPlayers($competition, $context->createPlayers(4));
        $context->generateRandomGroups($competition, groupsCount: 2)->assertCreated();
        PlayingTable::factory()->create([
            'tournament_id' => $competition->tournament_id,
            'number' => 1,
            'sort_order' => 1,
        ]);

        $this->postJson($context->apiUrl("competitions/{$competition->id}/check-in/bulk"), [
            'action' => 'mark_all_present',
        ])->assertOk();

        $game = Game::query()->where('competition_id', $competition->id)->orderBy('id')->firstOrFail();
        $context->recordSet($game, 1, 11, 0)->assertSuccessful();

        $this->assertSame(GameStatus::Finished, $game->fresh()->status);
        $this->assertSame(
            0,
            CompetitionEntryMember::query()
                ->where('competition_id', $competition->id)
                ->whereNull('checked_in_at')
                ->count(),
        );
        $this->assertSame(
            0,
            Group::query()->where('competition_id', $competition->id)->where(function ($query): void {
                $query->whereNotNull('playing_table_id')
                    ->orWhereNotNull('table_queued_at')
                    ->orWhereNotNull('table_assigned_at');
            })->count(),
        );
        $this->assertSame(0, Activity::query()->whereIn('description', $this->allocationAudits())->count());
        $this->assertFalse($this->app->resolved(ReconcileTournamentTableAllocationAction::class));
    }

    public function test_persisted_check_in_exception_does_not_block_a_set_when_disabled(): void
    {
        $this->disableAllocation();
        ['game' => $game, 'group' => $group] = $this->gameWithCheckInException();

        $this->tournamentContext()->recordSet($game, 1, 11, 0)->assertSuccessful();

        $this->assertSame(GameStatus::Finished, $game->fresh()->status);
        $this->assertNotNull($group->fresh()->check_in_exception_at);
        $this->assertFalse($this->app->resolved(ReconcileTournamentTableAllocationAction::class));
    }

    public function test_check_in_exception_still_blocks_a_set_when_enabled(): void
    {
        config(['tdm.table_allocation_enabled' => true]);
        ['game' => $game] = $this->gameWithCheckInException();

        $this->tournamentContext()->recordSet($game, 1, 11, 0)
            ->assertUnprocessable()
            ->assertJsonPath('errors.game.0', GroupPlayingTableGuard::SET_BLOCKED_BY_CHECK_IN_EXCEPTION_MESSAGE);

        $this->assertSame(GameStatus::Pending, $game->fresh()->status);
    }

    public function test_catalog_works_and_does_not_start_the_engine_when_disabled(): void
    {
        $this->disableAllocation();
        $context = $this->tournamentContext();
        $tournament = $context->createTournament();
        $base = $context->apiUrl("tournaments/{$tournament->id}/playing-tables");

        $tableId = (int) $this->postJson($base, ['number' => 4, 'name' => 'Central'])
            ->assertCreated()
            ->json('data.id');
        $url = $base.'/'.$tableId;

        $this->patchJson($url, ['name' => 'Lateral', 'active' => false])
            ->assertOk()
            ->assertJsonPath('data.name', 'Lateral')
            ->assertJsonPath('data.active', false);
        $this->patchJson($url, ['active' => true])
            ->assertOk()
            ->assertJsonPath('data.active', true);

        $this->postJson($base, ['number' => 4])->assertUnprocessable();

        $this->deleteJson($url)->assertNoContent();
        $this->assertDatabaseMissing('playing_tables', ['id' => $tableId]);

        $reservedId = (int) $this->postJson($base, ['number' => 5])->assertCreated()->json('data.id');
        $competition = $context->createCompetition();
        $competition->update(['tournament_id' => $tournament->id]);
        $players = $context->createPlayers(2);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players);
        $group->forceFill(['playing_table_id' => $reservedId])->save();

        $this->deleteJson($base.'/'.$reservedId)
            ->assertUnprocessable()
            ->assertJsonPath('errors.playing_table.0', GroupPlayingTableGuard::DELETE_RESERVED_TABLE_MESSAGE);
        $this->assertDatabaseHas('playing_tables', ['id' => $reservedId]);
        $this->assertFalse($this->app->resolved(ReconcileTournamentTableAllocationAction::class));
    }

    public function test_enabled_module_still_assigns_a_table_when_players_check_in(): void
    {
        config(['tdm.table_allocation_enabled' => true]);
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(2);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players);
        $context->generateRoundRobin($group)->assertCreated();
        $table = PlayingTable::factory()->create([
            'tournament_id' => $competition->tournament_id,
            'number' => 1,
            'sort_order' => 1,
        ]);

        $this->postJson($context->apiUrl("competitions/{$competition->id}/check-in/bulk"), [
            'action' => 'mark_all_present',
        ])->assertOk();

        $group->refresh();
        $this->assertSame($table->id, (int) $group->playing_table_id);
        $this->assertNotNull($group->table_queued_at);
        $this->assertNotNull($group->table_assigned_at);
        $this->assertTrue($this->app->resolved(ReconcileTournamentTableAllocationAction::class));
    }

    public function test_disabled_regeneration_does_not_audit_or_reconcile_table_releases(): void
    {
        $this->disableAllocation();
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $context->registerPlayers($competition, $context->createPlayers(4));
        $context->generateRandomGroups($competition, groupsCount: 2)->assertCreated();
        $table = PlayingTable::factory()->create([
            'tournament_id' => $competition->tournament_id,
            'number' => 1,
            'sort_order' => 1,
        ]);
        $group = Group::query()->where('competition_id', $competition->id)->firstOrFail();
        $group->forceFill([
            'playing_table_id' => $table->id,
            'table_assigned_at' => now(),
        ])->save();

        $context->regenerateRandomGroups($competition, groupsCount: 2)->assertCreated();

        $this->assertSame(0, Activity::query()->where('description', AuditAction::GROUP_PLAYING_TABLE_RELEASED->value)->count());
        $this->assertSame(
            0,
            Group::query()->where('competition_id', $competition->id)->whereNotNull('playing_table_id')->count(),
        );
        $this->assertDatabaseHas('playing_tables', ['id' => $table->id]);
        $this->assertFalse($this->app->resolved(ReconcileTournamentTableAllocationAction::class));
    }

    private function disableAllocation(): void
    {
        config(['tdm.table_allocation_enabled' => false]);
    }

    private function pendingAfterCommitCallbacks(): int
    {
        return (int) $this->app->make('db.transactions')
            ->callbackApplicableTransactions()
            ->sum(fn (object $record): int => count($record->getCallbacks()));
    }

    private function trackReconciler(): stdClass
    {
        $counter = new stdClass;
        $counter->calls = 0;

        $this->app->bind(ReconcileTournamentTableAllocationAction::class, function () use ($counter) {
            return new class($counter)
            {
                public function __construct(private stdClass $counter) {}

                public function __invoke(mixed ...$arguments): array
                {
                    $this->counter->calls++;

                    return ['assigned' => [], 'released' => []];
                }
            };
        });

        return $counter;
    }

    /**
     * @return array{group: Group, queued_at: string}
     */
    private function queuedGroupWithoutTable(): array
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(2);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players);
        $context->generateRoundRobin($group)->assertCreated();
        PlayingTable::factory()->create([
            'tournament_id' => $competition->tournament_id,
            'number' => 1,
            'sort_order' => 1,
        ]);
        $queuedAt = now()->subDay()->startOfSecond();
        $group->forceFill(['table_queued_at' => $queuedAt])->save();

        return [
            'group' => $group->fresh('competition.tournament'),
            'queued_at' => $queuedAt->toDateTimeString(),
        ];
    }

    /**
     * @return array{game: Game, group: Group}
     */
    private function gameWithCheckInException(): array
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(2);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players);
        $context->generateRoundRobin($group)->assertCreated();
        $group->forceFill(['check_in_exception_at' => now()])->save();

        return [
            'game' => Game::query()->where('group_id', $group->id)->firstOrFail(),
            'group' => $group,
        ];
    }

    private function assertAllocationRejected(callable $operation): void
    {
        try {
            $operation();
            $this->fail('La operación debía rechazarse.');
        } catch (ValidationException $exception) {
            $this->assertSame(
                [TableAllocation::DISABLED_MESSAGE],
                $exception->errors()['table_allocation'] ?? [],
            );
        }
    }

    /**
     * @return list<string>
     */
    private function allocationAudits(): array
    {
        return [
            AuditAction::GROUP_PLAYING_TABLE_ASSIGNED->value,
            AuditAction::GROUP_PLAYING_TABLE_RELEASED->value,
            AuditAction::GROUP_PLAYING_TABLE_MOVED->value,
            AuditAction::GROUP_CHECK_IN_EXCEPTION_GRANTED->value,
            AuditAction::GROUP_CHECK_IN_EXCEPTION_REVOKED->value,
            AuditAction::TOURNAMENT_TABLE_ALLOCATION_PAUSED->value,
            AuditAction::TOURNAMENT_TABLE_ALLOCATION_RESUMED->value,
            AuditAction::TOURNAMENT_PLAYING_TABLE_FAILURE_REPORTED->value,
        ];
    }
}
