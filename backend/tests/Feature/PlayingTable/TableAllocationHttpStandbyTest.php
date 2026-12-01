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
use App\Http\Middleware\AuthenticateKeycloak;
use App\Http\Middleware\EnsurePermission;
use App\Http\Middleware\EnsureTableAllocationEnabled;
use App\Models\Group;
use App\Models\PlayingTable;
use App\Support\Group\GroupPlayingTableGuard;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Routing\Middleware\SubstituteBindings;
use Illuminate\Testing\TestResponse;
use Spatie\Activitylog\Models\Activity;
use Tests\Support\GroupPlayingTableTestSetup;
use Tests\TestCase;

/**
 * TABLES-3 en standby, capa HTTP: 404 en la asignación, sin reemplazar sesión ni permisos.
 */
class TableAllocationHttpStandbyTest extends TestCase
{
    use GroupPlayingTableTestSetup;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    public function test_allocation_routes_run_auth_and_permission_before_the_flag(): void
    {
        $protected = [
            'tournaments.playing-tables.failure' => 'tournaments.manage',
            'tournaments.table-allocation.pause' => 'tournaments.manage',
            'tournaments.table-allocation.resume' => 'tournaments.manage',
            'tournaments.table-allocation.recalculate' => 'tournaments.manage',
            'tournaments.table-allocation.show' => 'groups.manage',
            'groups.table-status.show' => 'groups.manage',
            'groups.playing-table.update' => 'groups.manage',
            'groups.check-in-exception.store' => 'groups.manage',
            'groups.check-in-exception.destroy' => 'groups.manage',
        ];

        foreach ($protected as $name => $permission) {
            $this->assertSame([
                SubstituteBindings::class,
                AuthenticateKeycloak::class,
                EnsurePermission::class.':'.$permission,
                EnsureTableAllocationEnabled::class,
            ], $this->middlewareOf($name));
        }

        foreach ([
            'tournaments.playing-tables.store',
            'tournaments.playing-tables.update',
            'tournaments.playing-tables.destroy',
        ] as $name) {
            $middleware = $this->middlewareOf($name);
            $this->assertNotContains(EnsureTableAllocationEnabled::class, $middleware);
            $this->assertSame(AuthenticateKeycloak::class, $middleware[1]);
        }

        $this->assertNotContains(
            EnsureTableAllocationEnabled::class,
            $this->middlewareOf('tournaments.playing-tables.index'),
        );
    }

    public function test_disabled_allocation_endpoints_return_404_and_do_not_run(): void
    {
        config(['tdm.table_allocation_enabled' => false]);
        ['tournamentId' => $tournamentId, 'group' => $group, 'table' => $table, 'other' => $other] = $this->assignedGroup();
        $before = $this->snapshot($group, $table);

        foreach ($this->allocationCalls($tournamentId, $group->id, $table->id, $other->id) as $call) {
            $call()->assertNotFound();
        }

        $this->assertSame($before, $this->snapshot($group, $table));
        foreach ([
            ReconcileTournamentTableAllocationAction::class,
            PauseTableAllocationAction::class,
            ResumeTableAllocationAction::class,
            RecalculateTableAllocationAction::class,
            MoveGroupPlayingTableAction::class,
            ReportPlayingTableFailureAction::class,
            GrantGroupCheckInExceptionAction::class,
            RevokeGroupCheckInExceptionAction::class,
        ] as $action) {
            $this->assertFalse($this->app->resolved($action));
        }
    }

    public function test_disabled_module_still_authenticates_and_authorizes(): void
    {
        config(['tdm.table_allocation_enabled' => false]);
        ['tournamentId' => $tournamentId, 'group' => $group, 'table' => $table, 'other' => $other] = $this->assignedGroup();
        $this->flushHeaders();

        foreach ($this->allocationCalls($tournamentId, $group->id, $table->id, $other->id) as $call) {
            $call(null)->assertUnauthorized();
            $call(['scorekeeper'])->assertForbidden();
            $call(['player'])->assertForbidden();
        }

        $foreign = PlayingTable::factory()->create(['number' => 9]);
        $this->tableRequest('POST', "tournaments/{$tournamentId}/playing-tables/{$foreign->id}/failure")
            ->assertNotFound();
        $this->assertTrue($foreign->fresh()->active);
        $this->assertNull($group->fresh()->check_in_exception_at);
        $this->assertFalse($this->app->resolved(ReportPlayingTableFailureAction::class));
    }

    public function test_disabled_module_keeps_the_catalog_and_the_sports_cycle(): void
    {
        config(['tdm.table_allocation_enabled' => false]);
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(4);
        $context->registerPlayers($competition, $players);
        $context->generateRandomGroups($competition, groupsCount: 2)->assertCreated();
        $tournamentId = (int) $competition->tournament_id;
        $base = $context->apiUrl("tournaments/{$tournamentId}/playing-tables");

        $tableId = (int) $this->postJson($base, ['number' => 1])->assertCreated()->json('data.id');
        $this->getJson($base)->assertOk()->assertJsonPath('data.0.id', $tableId);
        $this->patchJson($base.'/'.$tableId, ['name' => 'Central'])->assertOk();

        $this->postJson($context->apiUrl("competitions/{$competition->id}/check-in/bulk"), [
            'action' => 'mark_all_present',
        ])->assertOk();

        $game = $competition->games()->orderBy('id')->firstOrFail();
        $context->recordSet($game, 1, 11, 0)->assertSuccessful();

        $this->tableAllocationOperation($tournamentId, 'pause')->assertNotFound();
        $this->assertSame(0, $competition->groups()->whereNotNull('playing_table_id')->count());
        $this->assertFalse($this->app->resolved(ReconcileTournamentTableAllocationAction::class));
        $this->assertFalse($this->app->resolved(PauseTableAllocationAction::class));
    }

    public function test_enabled_module_keeps_the_allocation_contract_and_permissions(): void
    {
        config(['tdm.table_allocation_enabled' => true]);
        ['tournamentId' => $tournamentId, 'group' => $group, 'table' => $table, 'other' => $other] = $this->assignedGroup();

        $this->tableAllocation($tournamentId)
            ->assertOk()
            ->assertJsonPath('data.tournament_id', $tournamentId)
            ->assertJsonPath('data.paused', false)
            ->assertJsonPath('data.tables.0.id', $table->id);

        $this->tableStatus($group)->assertOk()->assertJsonPath('data.group_id', $group->id);

        $this->tableAllocationOperation($tournamentId, 'pause')
            ->assertOk()
            ->assertJsonPath('data.paused', true);
        $this->assertNotNull($group->competition->tournament->fresh()->table_assignment_paused_at);

        $this->flushHeaders();
        $this->tableAllocation($tournamentId, null)->assertUnauthorized();
        $this->tableAllocation($tournamentId, ['scorekeeper'])->assertForbidden();
        $this->tableAllocationOperation($tournamentId, 'resume', null)->assertUnauthorized();
        $this->tableAllocationOperation($tournamentId, 'resume', ['player'])->assertForbidden();

        $foreign = PlayingTable::factory()->create(['number' => 9]);
        $this->tableRequest('POST', "tournaments/{$tournamentId}/playing-tables/{$foreign->id}/failure", ['organizer'])
            ->assertNotFound();
        $this->assertTrue($foreign->fresh()->active);

        $this->moveTable($group, $foreign->id, ['organizer'])
            ->assertUnprocessable()
            ->assertJsonPath('errors.playing_table_id.0', GroupPlayingTableGuard::TABLE_OTHER_TOURNAMENT_MESSAGE);
        $this->assertSame($table->id, (int) $group->fresh()->playing_table_id);

        $this->moveTable($group, $other->id, ['organizer'])->assertOk()->assertJsonPath('data.playing_table.id', $other->id);
        $this->assertSame($other->id, (int) $group->fresh()->playing_table_id);
    }

    /**
     * @return list<string>
     */
    private function middlewareOf(string $name): array
    {
        $this->app->make(Kernel::class);

        $router = $this->app->make('router');

        return $router->gatherRouteMiddleware($router->getRoutes()->getByName($name));
    }

    /**
     * @return array{tournamentId: int, group: Group, table: PlayingTable, other: PlayingTable}
     */
    private function assignedGroup(): array
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group] = $this->singlesGroupWithFixture($context);
        $tournamentId = (int) $competition->tournament_id;
        $table = $this->createTable($tournamentId, 1);
        $other = $this->createTable($tournamentId, 2);
        $queuedAt = now()->subHour()->startOfSecond();
        $group->forceFill([
            'playing_table_id' => $table->id,
            'table_assigned_at' => $queuedAt,
            'table_queued_at' => $queuedAt,
        ])->save();

        return compact('tournamentId', 'group', 'table', 'other');
    }

    /**
     * @return list<callable(?array): TestResponse>
     */
    private function allocationCalls(int $tournamentId, int $groupId, int $tableId, int $otherId): array
    {
        return [
            fn (?array $roles = ['organizer']) => $this->tableAllocation($tournamentId, $roles),
            fn (?array $roles = ['organizer']) => $this->tableRequest('GET', "groups/{$groupId}/table-status", $roles),
            fn (?array $roles = ['organizer']) => $this->tableAllocationOperation($tournamentId, 'pause', $roles),
            fn (?array $roles = ['organizer']) => $this->tableAllocationOperation($tournamentId, 'resume', $roles),
            fn (?array $roles = ['organizer']) => $this->tableAllocationOperation($tournamentId, 'recalculate', $roles),
            fn (?array $roles = ['organizer']) => $this->tableRequest('PUT', "groups/{$groupId}/playing-table", $roles, [
                'playing_table_id' => $otherId,
            ]),
            fn (?array $roles = ['organizer']) => $this->tableRequest('POST', "tournaments/{$tournamentId}/playing-tables/{$tableId}/failure", $roles),
            fn (?array $roles = ['organizer']) => $this->tableRequest('POST', "groups/{$groupId}/check-in-exception", $roles),
            fn (?array $roles = ['organizer']) => $this->tableRequest('DELETE', "groups/{$groupId}/check-in-exception", $roles),
        ];
    }

    /**
     * @return array{paused: mixed, table: int, queued: string, exception: mixed, active: bool, audits: int}
     */
    private function snapshot(Group $group, PlayingTable $table): array
    {
        $group->refresh();
        $tournament = $group->competition->tournament->fresh();

        return [
            'paused' => $tournament->table_assignment_paused_at,
            'table' => (int) $group->playing_table_id,
            'queued' => $group->table_queued_at->toDateTimeString(),
            'exception' => $group->check_in_exception_at,
            'active' => (bool) $table->fresh()->active,
            'audits' => Activity::query()->count(),
        ];
    }
}
