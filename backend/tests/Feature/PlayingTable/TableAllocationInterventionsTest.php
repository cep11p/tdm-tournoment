<?php

namespace Tests\Feature\PlayingTable;

use App\Actions\PlayingTable\ReconcileTournamentTableAllocationAction;
use App\Enums\AuditAction;
use App\Enums\TournamentStatus;
use App\Models\Competition;
use App\Models\Group;
use App\Models\Player;
use App\Models\PlayingTable;
use App\Models\Tournament;
use App\Support\Group\GroupPlayingTableGuard;
use App\Support\PlayingTable\TableAllocationScheduler;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use RuntimeException;
use Spatie\Activitylog\Models\Activity;
use Tests\Support\GroupPlayingTableTestSetup;
use Tests\Support\TableAllocationTestHelpers;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

/**
 * Intervenciones del organizador sobre la asignación de mesas (TABLES-3,
 * etapa 6): traslado, falla de mesa, pausa, reanudación y recálculo.
 */
class TableAllocationInterventionsTest extends TestCase
{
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

    // --- Traslado ---------------------------------------------------------------

    public function test_move_keeps_priority_audits_and_frees_the_old_table_for_the_queue(): void
    {
        [$one, , $three] = $this->tables(3, inactive: [2]);
        $playing = $this->singlesGroup([0, 1], 'Grupo A');
        $this->checkInEveryone($this->context, $this->singles);
        $playing->refresh();
        $queuedAt = $playing->table_queued_at->toISOString();
        $assignedAt = $playing->table_assigned_at->toISOString();

        $this->travel(1)->seconds();
        $waiting = $this->doublesGroup([[2, 3], [4, 5]], 'Grupo D');
        $this->checkInEveryone($this->context, $this->doubles);
        $this->assertSame($three->id, (int) $waiting->fresh()->playing_table_id);

        // El grupo D termina y libera la Mesa 3, destino del traslado.
        $this->finishGroupGames($this->context, $waiting);
        Activity::query()->delete();

        $this->travel(1)->seconds();
        $this->moveTable($playing, $three->id)
            ->assertOk()
            ->assertJsonPath('data.group_id', $playing->id)
            ->assertJsonPath('data.state', 'playing')
            ->assertJsonPath('data.playing_table', ['id' => $three->id, 'number' => 3, 'display_name' => 'Mesa 3'])
            ->assertJsonPath('data.queued_at', $queuedAt)
            ->assertJsonPath('data.assigned_at', $assignedAt);

        $activity = Activity::query()->sole();
        $this->assertSame(AuditAction::GROUP_PLAYING_TABLE_MOVED->value, $activity->description);
        $this->assertSame('groups', $activity->log_name);
        $this->assertSame(Group::class, $activity->subject_type);
        $this->assertSame($playing->id, $activity->subject_id);
        $this->assertSame(['playing_table_id' => $one->id, 'playing_table_display_name' => 'Mesa 1'], data_get($activity->properties, 'old'));
        $this->assertSame(['playing_table_id' => $three->id, 'playing_table_display_name' => 'Mesa 3'], data_get($activity->properties, 'new'));
        $this->assertSame([
            'group_id' => $playing->id,
            'group_name' => 'Grupo A',
            'from_playing_table_id' => $one->id,
            'from_playing_table_display_name' => 'Mesa 1',
            'to_playing_table_id' => $three->id,
            'to_playing_table_display_name' => 'Mesa 3',
            'reason' => 'manual',
        ], data_get($activity->properties, 'summary'));
        $this->assertSame($playing->id, data_get($activity->properties, 'context.group_id'));
    }

    public function test_move_is_allowed_while_paused_and_the_freed_table_is_assigned_on_resume(): void
    {
        [$one, $two] = $this->tables(2);
        $playing = $this->singlesGroup([0, 1], 'Grupo A');
        $this->checkInEveryone($this->context, $this->singles);
        $this->assertSame($one->id, (int) $playing->fresh()->playing_table_id);

        $this->tableAllocationOperation($this->tournament->id, 'pause')->assertOk();
        $waiting = $this->doublesGroup([[2, 3], [4, 5]], 'Grupo D');
        $this->checkInEveryone($this->context, $this->doubles);
        $this->assertNull($waiting->fresh()->playing_table_id, 'En pausa no se asigna.');

        // El traslado se permite en pausa; la mesa liberada no se asigna hasta reanudar.
        $this->moveTable($playing, $two->id)->assertOk()->assertJsonPath('data.playing_table.id', $two->id);
        $this->assertNull($waiting->fresh()->playing_table_id);

        $this->tableAllocationOperation($this->tournament->id, 'resume')->assertOk();
        $this->assertSame($one->id, (int) $waiting->fresh()->playing_table_id);
    }

    public function test_move_to_the_same_table_is_a_no_op_without_audit(): void
    {
        [$one] = $this->tables(1);
        $group = $this->singlesGroup([0, 1], 'Grupo A');
        $this->checkInEveryone($this->context, $this->singles);
        Activity::query()->delete();

        $this->moveTable($group, $one->id)->assertOk()->assertJsonPath('data.playing_table.id', $one->id);

        $this->assertSame(0, Activity::query()->count());
    }

    public function test_move_is_rejected_for_a_group_without_table(): void
    {
        [$one] = $this->tables(1);
        $group = $this->singlesGroup([0, 1], 'Grupo A');

        $this->moveTable($group, $one->id)
            ->assertUnprocessable()
            ->assertJsonPath('errors.group.0', GroupPlayingTableGuard::NO_ASSIGNED_TABLE_MESSAGE);

        $this->assertNull($group->fresh()->playing_table_id);
    }

    public function test_move_rejects_inactive_foreign_assigned_and_missing_tables(): void
    {
        [$one, $two, $inactive] = $this->tables(3, inactive: [3]);
        $first = $this->singlesGroup([0, 1], 'Grupo A');
        $second = $this->doublesGroup([[2, 3], [4, 5]], 'Grupo D');
        $this->checkInEveryone($this->context, $this->singles);
        $this->checkInEveryone($this->context, $this->doubles);
        $this->assertSame($two->id, (int) $second->fresh()->playing_table_id);
        $foreign = PlayingTable::factory()->create(['number' => 9]);
        Activity::query()->delete();

        $cases = [
            [$inactive->id, GroupPlayingTableGuard::TABLE_INACTIVE_MESSAGE],
            [$foreign->id, GroupPlayingTableGuard::TABLE_OTHER_TOURNAMENT_MESSAGE],
            [$two->id, GroupPlayingTableGuard::TABLE_ASSIGNED_TO_OTHER_GROUP_MESSAGE],
        ];

        foreach ($cases as [$tableId, $message]) {
            $this->moveTable($first, $tableId)
                ->assertUnprocessable()
                ->assertJsonPath('errors.playing_table_id.0', $message);
        }

        $this->moveTable($first, 999999)->assertUnprocessable()->assertJsonValidationErrors('playing_table_id');
        $this->tableRequest('PUT', "groups/{$first->id}/playing-table")->assertUnprocessable()->assertJsonValidationErrors('playing_table_id');

        $this->assertSame($one->id, (int) $first->fresh()->playing_table_id);
        $this->assertSame($two->id, (int) $second->fresh()->playing_table_id);
        $this->assertSame(0, Activity::query()->count());
    }

    public function test_unique_index_violation_on_move_is_translated_to_422(): void
    {
        [$one, $two] = $this->tables(2);
        $group = $this->singlesGroup([0, 1], 'Grupo A');
        $other = $this->singlesGroup([2, 3], 'Grupo B');
        $this->checkInEveryone($this->context, $this->singles);
        $this->finishGroupGames($this->context, $other);
        $this->assertNull($two->fresh()->reservingGroup);

        // Simula una asignación concurrente confirmada entre la validación y el UPDATE.
        Group::updating(function (Group $updating) use ($group, $other, $two): void {
            if ((int) $updating->id === (int) $group->id) {
                DB::table('groups')->where('id', $other->id)->update(['playing_table_id' => $two->id]);
            }
        });

        $this->moveTable($group, $two->id)
            ->assertUnprocessable()
            ->assertJsonPath('errors.playing_table_id.0', GroupPlayingTableGuard::TABLE_ASSIGNED_TO_OTHER_GROUP_MESSAGE);

        $this->assertSame($one->id, (int) $group->fresh()->playing_table_id);
    }

    public function test_move_is_rejected_outside_the_allocation_and_with_finished_tournament(): void
    {
        [$one, $two] = $this->tables(2);
        $team = $this->context->createTeamCompetition();
        $teamGroup = $this->context->createGroup($team);

        $this->moveTable($teamGroup, $one->id)
            ->assertUnprocessable()
            ->assertJsonPath('errors.group.0', GroupPlayingTableGuard::TABLE_ALLOCATION_GROUP_ONLY_MESSAGE);

        $group = $this->singlesGroup([0, 1], 'Grupo A');
        $this->checkInEveryone($this->context, $this->singles);
        $this->tournament->update(['status' => TournamentStatus::Finished]);

        $this->moveTable($group, $two->id)
            ->assertUnprocessable()
            ->assertJsonPath('errors.tournament.0', TournamentLifecycleGuard::LOCK_MESSAGE);
    }

    // --- Falla de mesa ----------------------------------------------------------

    public function test_failure_with_target_moves_the_group_and_deactivates_the_table(): void
    {
        [$one, , $three] = $this->tables(3);
        $group = $this->singlesGroup([0, 1], 'Grupo A');
        $other = $this->singlesGroup([2, 3], 'Grupo B');
        $this->checkInEveryone($this->context, $this->singles);
        $this->finishGroupGames($this->context, $other);
        $group->refresh();
        $queuedAt = $group->table_queued_at->toISOString();
        Activity::query()->delete();

        $this->reportTableFailure($one, ['target_playing_table_id' => $three->id, 'reason' => '  Red rota  '])
            ->assertOk()
            ->assertJsonPath('data.tournament_id', $this->tournament->id)
            ->assertJsonPath('data.tables.0.id', $one->id)
            ->assertJsonPath('data.tables.0.active', false)
            ->assertJsonPath('data.tables.0.group', null)
            ->assertJsonPath('data.tables.2.group.id', $group->id);

        $this->assertFalse($one->fresh()->active);
        $this->assertSame($three->id, (int) $group->fresh()->playing_table_id);
        $this->assertSame($queuedAt, $group->fresh()->table_queued_at->toISOString());

        $failure = $this->latestActivity(AuditAction::TOURNAMENT_PLAYING_TABLE_FAILURE_REPORTED);
        $this->assertSame('tournaments', $failure->log_name);
        $this->assertSame(Tournament::class, $failure->subject_type);
        $this->assertSame($this->tournament->id, $failure->subject_id);
        $this->assertSame(['active' => true], data_get($failure->properties, 'old'));
        $this->assertSame(['active' => false], data_get($failure->properties, 'new'));
        $this->assertSame([
            'playing_table_id' => $one->id,
            'playing_table_display_name' => 'Mesa 1',
            'affected_group_id' => $group->id,
            'affected_group_name' => 'Grupo A',
            'outcome' => 'moved',
            'target_playing_table_id' => $three->id,
        ], data_get($failure->properties, 'summary'));
        $this->assertSame('Red rota', data_get($failure->properties, 'reason'));
        $this->assertSame($this->tournament->id, data_get($failure->properties, 'context.tournament_id'));

        $moved = $this->latestActivity(AuditAction::GROUP_PLAYING_TABLE_MOVED);
        $this->assertSame('table_failure', data_get($moved->properties, 'summary.reason'));
        $this->assertSame($three->id, data_get($moved->properties, 'summary.to_playing_table_id'));
        $this->assertSame(2, Activity::query()->count());
    }

    public function test_failure_without_target_returns_the_group_to_the_queue_with_its_priority(): void
    {
        [$one, $two] = $this->tables(2);
        $first = $this->singlesGroup([0, 1], 'Grupo A');
        $second = $this->singlesGroup([2, 3], 'Grupo B');
        $this->checkInEveryone($this->context, $this->singles);
        $first->refresh();
        $originalQueuedAt = $first->table_queued_at->toISOString();

        $this->travel(1)->seconds();
        $later = $this->doublesGroup([[4, 5], [6, 7]], 'Grupo D');
        $this->checkInEveryone($this->context, $this->doubles);
        $this->assertNull($later->fresh()->playing_table_id);
        Activity::query()->delete();

        $this->reportTableFailure($one)
            ->assertOk()
            ->assertJsonPath('data.queue.0.group_id', $first->id)
            ->assertJsonPath('data.queue.0.queued_at', $originalQueuedAt)
            ->assertJsonPath('data.queue.1.group_id', $later->id);

        $first->refresh();
        $this->assertNull($first->playing_table_id);
        $this->assertNull($first->table_assigned_at);
        $this->assertSame($originalQueuedAt, $first->table_queued_at->toISOString());
        $this->assertSame($two->id, (int) $second->fresh()->playing_table_id, 'Nunca se desplaza a un grupo que juega.');

        $this->assertSame('queued', data_get($this->latestActivity(AuditAction::TOURNAMENT_PLAYING_TABLE_FAILURE_REPORTED)->properties, 'summary.outcome'));
        $released = $this->latestActivity(AuditAction::GROUP_PLAYING_TABLE_RELEASED);
        $this->assertSame('table_failure', data_get($released->properties, 'summary.reason'));
        $this->assertSame('table_failure', data_get($released->properties, 'summary.trigger'));
        $this->assertSame($one->id, data_get($released->properties, 'summary.playing_table_id'));
        $this->assertNotNull(data_get($released->properties, 'summary.assigned_at'));

        // La próxima mesa libre va al grupo interrumpido antes que al que entró después.
        $this->finishGroupGames($this->context, $second);
        $this->assertSame($two->id, (int) $first->fresh()->playing_table_id);
        $this->assertNull($later->fresh()->playing_table_id);
    }

    public function test_failure_without_target_reassigns_a_free_table_in_the_same_request(): void
    {
        [$one, $two] = $this->tables(2);
        $group = $this->singlesGroup([0, 1], 'Grupo A');
        $other = $this->singlesGroup([2, 3], 'Grupo B');
        $this->checkInEveryone($this->context, $this->singles);
        $this->finishGroupGames($this->context, $other);

        $this->reportTableFailure($one)->assertOk()->assertJsonPath('data.tables.1.group.id', $group->id);

        $this->assertSame($two->id, (int) $group->fresh()->playing_table_id);
        $this->assertSame('table_failure', data_get($this->latestActivity(AuditAction::GROUP_PLAYING_TABLE_ASSIGNED)->properties, 'summary.trigger'));
    }

    public function test_failure_while_paused_keeps_the_group_waiting(): void
    {
        [$one, $two] = $this->tables(2);
        $group = $this->singlesGroup([0, 1], 'Grupo A');
        $other = $this->singlesGroup([2, 3], 'Grupo B');
        $this->checkInEveryone($this->context, $this->singles);
        $this->finishGroupGames($this->context, $other);
        $this->tableAllocationOperation($this->tournament->id, 'pause')->assertOk();

        $this->reportTableFailure($one)->assertOk()->assertJsonPath('data.queue.0.state', 'waiting');
        $this->assertNull($group->fresh()->playing_table_id);

        $this->tableAllocationOperation($this->tournament->id, 'resume')->assertOk();
        $this->assertSame($two->id, (int) $group->fresh()->playing_table_id);
    }

    public function test_failure_of_a_free_table_only_deactivates_it(): void
    {
        [, $two] = $this->tables(2);
        $this->singlesGroup([0, 1], 'Grupo A');
        $this->checkInEveryone($this->context, $this->singles);
        Activity::query()->delete();

        $this->reportTableFailure($two, ['target_playing_table_id' => $two->id])->assertOk();

        $this->assertFalse($two->fresh()->active);
        $failure = Activity::query()->sole();
        $this->assertSame(AuditAction::TOURNAMENT_PLAYING_TABLE_FAILURE_REPORTED->value, $failure->description);
        $this->assertSame('none', data_get($failure->properties, 'summary.outcome'));
        $this->assertNull(data_get($failure->properties, 'summary.affected_group_id'));
        $this->assertNull(data_get($failure->properties, 'summary.target_playing_table_id'));
    }

    public function test_failure_rejects_an_inactive_table_and_invalid_targets(): void
    {
        [$one, $two, $inactive] = $this->tables(3, inactive: [3]);
        $first = $this->singlesGroup([0, 1], 'Grupo A');
        $second = $this->singlesGroup([2, 3], 'Grupo B');
        $this->checkInEveryone($this->context, $this->singles);
        $foreign = PlayingTable::factory()->create(['number' => 9]);
        Activity::query()->delete();

        $this->reportTableFailure($inactive)
            ->assertUnprocessable()
            ->assertJsonPath('errors.playing_table.0', GroupPlayingTableGuard::TABLE_ALREADY_INACTIVE_MESSAGE);

        $cases = [
            [$inactive->id, GroupPlayingTableGuard::TABLE_INACTIVE_MESSAGE],
            [$one->id, GroupPlayingTableGuard::TABLE_INACTIVE_MESSAGE],
            [$foreign->id, GroupPlayingTableGuard::TABLE_OTHER_TOURNAMENT_MESSAGE],
            [$two->id, GroupPlayingTableGuard::TABLE_ASSIGNED_TO_OTHER_GROUP_MESSAGE],
        ];

        foreach ($cases as [$targetId, $message]) {
            $this->reportTableFailure($one, ['target_playing_table_id' => $targetId])
                ->assertUnprocessable()
                ->assertJsonPath('errors.target_playing_table_id.0', $message);
        }

        $this->reportTableFailure($one, ['target_playing_table_id' => 999999, 'reason' => str_repeat('x', 501)])
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['target_playing_table_id', 'reason']);

        $this->assertTrue($one->fresh()->active);
        $this->assertSame($one->id, (int) $first->fresh()->playing_table_id);
        $this->assertSame($two->id, (int) $second->fresh()->playing_table_id);
        $this->assertSame(0, Activity::query()->count());
    }

    public function test_failure_of_a_table_of_another_tournament_is_not_found(): void
    {
        $foreign = PlayingTable::factory()->create(['number' => 1]);

        $this->tableRequest('POST', "tournaments/{$this->tournament->id}/playing-tables/{$foreign->id}/failure")->assertNotFound();
        $this->assertTrue($foreign->fresh()->active);
    }

    public function test_deactivating_a_table_with_a_group_still_points_to_the_failure_flow(): void
    {
        [$one] = $this->tables(1);
        $this->singlesGroup([0, 1], 'Grupo A');
        $this->checkInEveryone($this->context, $this->singles);

        $this->patchJson("/api/v1/tournaments/{$this->tournament->id}/playing-tables/{$one->id}", ['active' => false])
            ->assertUnprocessable()
            ->assertJsonPath('errors.playing_table.0', GroupPlayingTableGuard::DEACTIVATE_RESERVED_TABLE_MESSAGE);
    }

    // --- Pausa y reanudación ----------------------------------------------------

    public function test_pause_and_resume_follow_the_fifo_queue_and_are_audited(): void
    {
        [$one, $two] = $this->tables(2);
        $first = $this->singlesGroup([0, 1], 'Grupo A');
        $this->checkInEveryone($this->context, $this->singles);
        Activity::query()->delete();

        $this->tableAllocationOperation($this->tournament->id, 'pause')
            ->assertOk()
            ->assertJsonPath('data.paused', true);
        $pausedAt = $this->tournament->fresh()->table_assignment_paused_at->toISOString();

        $paused = Activity::query()->sole();
        $this->assertSame(AuditAction::TOURNAMENT_TABLE_ALLOCATION_PAUSED->value, $paused->description);
        $this->assertSame('tournaments', $paused->log_name);
        $this->assertSame(['paused_at' => $pausedAt], data_get($paused->properties, 'new'));
        $this->assertSame(['tournament_id' => $this->tournament->id], data_get($paused->properties, 'summary'));

        // Durante la pausa: el grupo con mesa sigue y la libera; la cola se actualiza.
        $this->travel(1)->seconds();
        $second = $this->doublesGroup([[2, 3], [4, 5]], 'Grupo D');
        $this->checkInEveryone($this->context, $this->doubles);
        $this->travel(1)->seconds();
        $third = $this->singlesGroup([6, 7], 'Grupo C');
        $this->checkInEveryone($this->context, $this->singles);
        $this->assertSame($one->id, (int) $first->fresh()->playing_table_id);
        $this->finishGroupGames($this->context, $first);
        $this->assertNull($first->fresh()->playing_table_id);
        $this->assertNull($second->fresh()->playing_table_id);
        $this->assertNotNull($third->fresh()->table_queued_at);

        $this->tableAllocation($this->tournament->id)
            ->assertJsonPath('data.queue.0.group_id', $second->id)
            ->assertJsonPath('data.queue.1.group_id', $third->id);

        $this->tableAllocationOperation($this->tournament->id, 'resume')
            ->assertOk()
            ->assertJsonPath('data.paused', false)
            ->assertJsonPath('data.paused_at', null)
            ->assertJsonPath('data.queue', []);

        $this->assertSame($one->id, (int) $second->fresh()->playing_table_id);
        $this->assertSame($two->id, (int) $third->fresh()->playing_table_id);

        $resumed = $this->latestActivity(AuditAction::TOURNAMENT_TABLE_ALLOCATION_RESUMED);
        $this->assertSame(['paused_at' => $pausedAt], data_get($resumed->properties, 'old'));
        $this->assertSame(['tournament_id' => $this->tournament->id, 'assignments_count' => 2], data_get($resumed->properties, 'summary'));

        $assignments = Activity::query()->where('description', AuditAction::GROUP_PLAYING_TABLE_ASSIGNED->value)->orderBy('id')->get();
        $this->assertCount(2, $assignments);
        $this->assertSame(['resume', 'resume'], $assignments->map(fn (Activity $activity) => data_get($activity->properties, 'summary.trigger'))->all());
    }

    public function test_pause_and_resume_are_idempotent(): void
    {
        $this->tables(1);
        $this->singlesGroup([0, 1], 'Grupo A');
        Activity::query()->delete();

        $this->tableAllocationOperation($this->tournament->id, 'resume')->assertOk()->assertJsonPath('data.paused', false);
        $this->assertSame(0, Activity::query()->count());

        $this->tableAllocationOperation($this->tournament->id, 'pause')->assertOk();
        $pausedAt = $this->tournament->fresh()->table_assignment_paused_at;
        $this->travel(1)->minutes();
        $this->tableAllocationOperation($this->tournament->id, 'pause')->assertOk()->assertJsonPath('data.paused', true);
        $this->assertEquals($pausedAt, $this->tournament->fresh()->table_assignment_paused_at);
        $this->assertSame(1, Activity::query()->count());

        $this->tableAllocationOperation($this->tournament->id, 'resume')->assertOk();
        $this->tableAllocationOperation($this->tournament->id, 'resume')->assertOk();
        $this->assertSame(1, Activity::query()->where('description', AuditAction::TOURNAMENT_TABLE_ALLOCATION_RESUMED->value)->count());
        $this->assertSame(0, data_get($this->latestActivity(AuditAction::TOURNAMENT_TABLE_ALLOCATION_RESUMED)->properties, 'summary.assignments_count'));
    }

    public function test_resume_failure_is_logged_and_keeps_the_pause(): void
    {
        $this->tables(1);
        $group = $this->singlesGroup([0, 1], 'Grupo A');
        $this->tableAllocationOperation($this->tournament->id, 'pause')->assertOk();
        $this->checkInEveryone($this->context, $this->singles);

        Group::retrieved(function (): never {
            throw new RuntimeException('Fallo simulado');
        });
        Log::spy();

        $this->tableAllocationOperation($this->tournament->id, 'resume')->assertServerError();

        Log::shouldHaveReceived('error')
            ->withArgs(fn (string $message, array $context): bool => $message === TableAllocationScheduler::FAILURE_LOG_MESSAGE
                && $context['tournament_id'] === $this->tournament->id
                && $context['trigger'] === 'resume')
            ->once();

        Group::flushEventListeners();
        $this->assertTrue($this->tournament->fresh()->isTableAssignmentPaused());
        $this->assertNull($group->fresh()->playing_table_id);
        $this->assertSame(0, Activity::query()->where('description', AuditAction::TOURNAMENT_TABLE_ALLOCATION_RESUMED->value)->count());
    }

    // --- Recálculo --------------------------------------------------------------

    public function test_recalculate_runs_the_reconciler_and_audits_only_its_effects(): void
    {
        [$one] = $this->tables(1);
        $group = $this->singlesGroup([0, 1], 'Grupo A');

        // Una reconciliación posterior al commit falló: el grupo quedó sin mesa.
        $this->app->bind(ReconcileTournamentTableAllocationAction::class, function (): never {
            throw new RuntimeException('Fallo simulado');
        });
        $this->checkInEveryone($this->context, $this->singles);
        $this->app->offsetUnset(ReconcileTournamentTableAllocationAction::class);
        $this->assertNull($group->fresh()->playing_table_id);
        Activity::query()->delete();

        $this->tableAllocationOperation($this->tournament->id, 'recalculate')
            ->assertOk()
            ->assertJsonPath('data.tables.0.group.id', $group->id);

        $this->assertSame($one->id, (int) $group->fresh()->playing_table_id);
        $assigned = Activity::query()->sole();
        $this->assertSame(AuditAction::GROUP_PLAYING_TABLE_ASSIGNED->value, $assigned->description);
        $this->assertSame('manual_recalculation', data_get($assigned->properties, 'summary.trigger'));

        // Sin cambios: no audita ni modifica nada.
        $this->tableAllocationOperation($this->tournament->id, 'recalculate')->assertOk();
        $this->assertSame(1, Activity::query()->count());
    }

    public function test_recalculate_failure_is_logged_with_tournament_and_trigger(): void
    {
        $this->app->bind(ReconcileTournamentTableAllocationAction::class, function (): never {
            throw new RuntimeException('Fallo simulado');
        });
        Log::spy();

        $this->tableAllocationOperation($this->tournament->id, 'recalculate')->assertServerError();

        Log::shouldHaveReceived('error')
            ->withArgs(fn (string $message, array $context): bool => $message === TableAllocationScheduler::FAILURE_LOG_MESSAGE
                && $context['tournament_id'] === $this->tournament->id
                && $context['trigger'] === 'manual_recalculation'
                && $context['exception'] instanceof RuntimeException)
            ->once();
    }

    public function test_recalculate_does_not_affect_other_tournaments(): void
    {
        $this->tables(1);
        $group = $this->singlesGroup([0, 1], 'Grupo A');
        $this->app->bind(ReconcileTournamentTableAllocationAction::class, function (): never {
            throw new RuntimeException('Fallo simulado');
        });
        $this->checkInEveryone($this->context, $this->singles);
        $this->app->offsetUnset(ReconcileTournamentTableAllocationAction::class);

        $other = $this->tournamentContext()->createCompetition();
        $this->tableAllocationOperation((int) $other->tournament_id, 'recalculate')->assertOk();

        $this->assertNull($group->fresh()->playing_table_id);
    }

    // --- Permisos y torneo finalizado --------------------------------------------

    public function test_mutations_require_session_and_their_permission(): void
    {
        [$one, $two] = $this->tables(2);
        $group = $this->singlesGroup([0, 1], 'Grupo A');
        $this->checkInEveryone($this->context, $this->singles);
        $this->flushHeaders();

        $requests = [
            fn (?array $roles) => $this->moveTable($group, $two->id, $roles),
            fn (?array $roles) => $this->reportTableFailure($two, [], $roles),
            fn (?array $roles) => $this->tableAllocationOperation($this->tournament->id, 'pause', $roles),
            fn (?array $roles) => $this->tableAllocationOperation($this->tournament->id, 'resume', $roles),
            fn (?array $roles) => $this->tableAllocationOperation($this->tournament->id, 'recalculate', $roles),
        ];

        foreach ($requests as $request) {
            $request(null)->assertUnauthorized();
            $request(['scorekeeper'])->assertForbidden();
            $request(['player'])->assertForbidden();
        }

        $this->assertSame($one->id, (int) $group->fresh()->playing_table_id);
        $this->assertTrue($two->fresh()->active);
        $this->assertFalse($this->tournament->fresh()->isTableAssignmentPaused());

        foreach ($requests as $request) {
            $request(['admin'])->assertOk();
        }
    }

    public function test_mutations_are_rejected_when_the_tournament_is_finished(): void
    {
        [$one] = $this->tables(1);
        $this->tournament->update(['status' => TournamentStatus::Finished]);

        foreach ([
            $this->reportTableFailure($one),
            $this->tableAllocationOperation($this->tournament->id, 'pause'),
            $this->tableAllocationOperation($this->tournament->id, 'resume'),
            $this->tableAllocationOperation($this->tournament->id, 'recalculate'),
        ] as $response) {
            $response->assertUnprocessable()->assertJsonPath('errors.tournament.0', TournamentLifecycleGuard::LOCK_MESSAGE);
        }

        $this->assertTrue($one->fresh()->active);
    }

    // --- Helpers ----------------------------------------------------------------

    /**
     * @param  list<int>  $inactive  Números de mesa inactivos.
     * @return list<PlayingTable>
     */
    private function tables(int $count, array $inactive = []): array
    {
        $tables = [];

        for ($number = 1; $number <= $count; $number++) {
            $tables[] = $this->createTable($this->tournament->id, $number, ['active' => ! in_array($number, $inactive, true)]);
        }

        return $tables;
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
