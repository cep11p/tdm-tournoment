<?php

namespace Tests\Feature\PlayingTable;

use App\Actions\PlayingTable\ReconcileTournamentTableAllocationAction;
use App\Enums\AuditAction;
use App\Enums\GameStatus;
use App\Enums\GroupPlayerStatus;
use App\Enums\TableAllocationTrigger;
use App\Enums\TournamentStatus;
use App\Models\Competition;
use App\Models\CompetitionEntryMember;
use App\Models\Game;
use App\Models\Group;
use App\Models\Player;
use App\Models\Tournament;
use App\Support\PlayingTable\TableAllocationScheduler;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Log;
use Illuminate\Testing\TestResponse;
use RuntimeException;
use Spatie\Activitylog\Models\Activity;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\GroupPlayingTableTestSetup;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

/**
 * Reconciliador de asignación automática de mesas (TABLES-3, etapa 3).
 */
class TableAllocationReconcilerTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;
    use GroupPlayingTableTestSetup;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    // --- Asignación inicial -------------------------------------------------

    public function test_ready_group_receives_the_lowest_numbered_active_free_table(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $tournamentId = (int) $competition->tournament_id;
        $this->createTable($tournamentId, 3);
        $this->createTable($tournamentId, 1, ['active' => false]);
        $two = $this->createTable($tournamentId, 2);
        ['group' => $group] = $this->groupIn($context, $competition, 3);

        $this->assertNull($group->fresh()->playing_table_id, 'Sin acreditación no hay mesa.');

        $this->checkInAll($context, $competition);

        $group->refresh();
        $this->assertSame($two->id, (int) $group->playing_table_id);
        $this->assertNotNull($group->table_queued_at);
        $this->assertNotNull($group->table_assigned_at);

        $activity = $this->lastActivity(AuditAction::GROUP_PLAYING_TABLE_ASSIGNED);
        $this->assertSame('groups', $activity->log_name);
        $this->assertSame($group->id, $activity->subject_id);
        $this->assertSame(['playing_table_id' => $two->id, 'playing_table_display_name' => 'Mesa 2'], data_get($activity->properties, 'new'));
        $this->assertSame([
            'group_id' => $group->id,
            'group_name' => 'Grupo A',
            'competition_id' => $competition->id,
            'playing_table_id' => $two->id,
            'playing_table_display_name' => 'Mesa 2',
            'queued_at' => $group->table_queued_at->toISOString(),
            'queue_position' => 1,
            'check_in_exception' => false,
            'trigger' => 'automatic',
            'skipped_groups' => [],
        ], data_get($activity->properties, 'summary'));
    }

    public function test_doubles_group_is_assigned_only_when_both_members_are_checked_in(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createDoublesCompetition();
        $table = $this->createTable((int) $competition->tournament_id, 1);
        $players = $context->createPlayers(4);
        $entries = $context->registerPairs($competition, array_chunk($players, 2));
        $group = $context->createGroupWithEntries($competition, $entries);
        $context->generateRoundRobin($group)->assertCreated();

        foreach ([$players[0], $players[2], $players[3]] as $player) {
            $this->checkIn($context, $competition, $player)->assertOk();
        }

        $this->assertNull($group->fresh()->playing_table_id);

        $this->checkIn($context, $competition, $players[1])->assertOk();

        $this->assertSame($table->id, (int) $group->fresh()->playing_table_id);
    }

    public function test_group_with_in_progress_game_without_table_is_assigned(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition(setsToWin: 2);
        ['group' => $group, 'games' => $games] = $this->groupIn($context, $competition, 2);
        $this->checkInAll($context, $competition);
        $context->recordSet($games->first(), 1, 11, 3)->assertSuccessful();
        $this->assertSame(GameStatus::InProgress, $games->first()->fresh()->status);

        $table = $this->createTableViaApi($competition->tournament, 1);

        $this->assertSame($table, (int) $group->fresh()->playing_table_id);
    }

    // --- Cola FIFO ----------------------------------------------------------

    public function test_queue_is_fifo_across_categories_of_the_tournament(): void
    {
        $context = $this->tournamentContext();
        $singles = $context->createCompetition();
        $tournament = $singles->tournament;
        $doubles = $this->doublesIn($context, $tournament);
        $table = $this->createTable($tournament->id, 1);

        ['group' => $doublesGroup] = $this->doublesGroupIn($context, $doubles, 2);
        ['group' => $singlesGroup] = $this->groupIn($context, $singles, 2, 'Grupo S');
        ['group' => $lateGroup] = $this->groupIn($context, $singles, 2, 'Grupo T');

        $this->checkInAll($context, $doubles);
        $this->travel(1)->seconds();
        $this->checkInAll($context, $singles);

        $this->assertSame($table->id, (int) $doublesGroup->fresh()->playing_table_id);
        $this->assertNull($singlesGroup->fresh()->playing_table_id);
        $this->assertNull($lateGroup->fresh()->playing_table_id);
        $this->assertTrue($doublesGroup->fresh()->table_queued_at->lt($singlesGroup->fresh()->table_queued_at));
        // Mismo instante de ingreso: desempata el id del grupo.
        $this->assertEquals($singlesGroup->fresh()->table_queued_at, $lateGroup->fresh()->table_queued_at);

        $this->finishOpenGames($context, $doublesGroup);

        $this->assertNull($doublesGroup->fresh()->playing_table_id);
        $this->assertSame($table->id, (int) $singlesGroup->fresh()->playing_table_id);
        $this->assertNull($lateGroup->fresh()->playing_table_id);

        $this->finishOpenGames($context, $singlesGroup);

        $this->assertSame($table->id, (int) $lateGroup->fresh()->playing_table_id);
    }

    public function test_waiting_groups_keep_their_priority_until_a_table_frees_up(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $tournamentId = (int) $competition->tournament_id;
        $this->createTable($tournamentId, 1);
        ['group' => $first] = $this->groupIn($context, $competition, 2, 'Grupo A');
        ['group' => $second] = $this->groupIn($context, $competition, 2, 'Grupo B');
        ['group' => $third] = $this->groupIn($context, $competition, 2, 'Grupo C');

        $this->checkInGroup($context, $competition, $first);
        $this->travel(1)->seconds();
        $this->checkInGroup($context, $competition, $second);
        $this->travel(1)->seconds();
        $this->checkInGroup($context, $competition, $third);

        $queuedAt = $second->fresh()->table_queued_at;
        $this->travel(5)->seconds();

        $added = $this->createTableViaApi($competition->tournament, 2);

        $this->assertSame($added, (int) $second->fresh()->playing_table_id);
        $this->assertEquals($queuedAt, $second->fresh()->table_queued_at);
        $this->assertNull($third->fresh()->playing_table_id);
        // La cola solo contiene grupos sin mesa: el segundo grupo encabeza la cola.
        $this->assertSame(1, data_get($this->lastActivity(AuditAction::GROUP_PLAYING_TABLE_ASSIGNED)->properties, 'summary.queue_position'));
    }

    // --- Liberación y reasignación -----------------------------------------

    public function test_last_result_releases_the_table_and_reassigns_it_in_the_same_request(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $table = $this->createTable((int) $competition->tournament_id, 1);
        ['group' => $playing] = $this->groupIn($context, $competition, 2, 'Grupo A');
        ['group' => $waiting] = $this->groupIn($context, $competition, 2, 'Grupo B');
        $this->checkInAll($context, $competition);
        $this->assertSame($table->id, (int) $playing->fresh()->playing_table_id);

        $assignedAt = $playing->fresh()->table_assigned_at->toISOString();
        $this->finishOpenGames($context, $playing);

        $playing->refresh();
        $this->assertNull($playing->playing_table_id);
        $this->assertNull($playing->table_queued_at);
        $this->assertNull($playing->table_assigned_at);
        $this->assertSame($table->id, (int) $waiting->fresh()->playing_table_id);

        $released = $this->lastActivity(AuditAction::GROUP_PLAYING_TABLE_RELEASED);
        $this->assertSame($playing->id, $released->subject_id);
        $this->assertSame(['playing_table_id' => $table->id, 'playing_table_display_name' => 'Mesa 1'], data_get($released->properties, 'old'));
        $this->assertSame([
            'group_id' => $playing->id,
            'group_name' => 'Grupo A',
            'playing_table_id' => $table->id,
            'playing_table_display_name' => 'Mesa 1',
            'assigned_at' => $assignedAt,
            'reason' => 'completed',
            'trigger' => 'automatic',
        ], data_get($released->properties, 'summary'));
    }

    public function test_withdrawal_that_closes_the_last_open_games_releases_the_table(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $table = $this->createTable((int) $competition->tournament_id, 1);
        ['group' => $group, 'players' => $players] = $this->groupIn($context, $competition, 2);
        $this->checkInAll($context, $competition);
        $this->assertSame($table->id, (int) $group->fresh()->playing_table_id);

        $this->withdraw($context, $group, $players[1]);

        $this->assertNull($group->fresh()->playing_table_id);
        $this->assertSame('completed', data_get($this->lastActivity(AuditAction::GROUP_PLAYING_TABLE_RELEASED)->properties, 'summary.reason'));
    }

    public function test_check_in_after_the_group_finished_does_not_requeue_it(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createTable((int) $competition->tournament_id, 1);
        ['group' => $group, 'players' => $players] = $this->groupIn($context, $competition, 2);
        $this->checkInAll($context, $competition);
        $this->finishOpenGames($context, $group);
        $this->undoCheckIn($context, $competition, $players[0])->assertOk();

        $this->checkIn($context, $competition, $players[0])->assertOk();

        $group->refresh();
        $this->assertNull($group->playing_table_id);
        $this->assertNull($group->table_queued_at);
        $this->assertSame(1, Game::query()->where('group_id', $group->id)->count());
    }

    public function test_finished_group_regains_a_place_at_the_end_when_the_organizer_adds_a_participant(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createTable((int) $competition->tournament_id, 1);
        ['group' => $finished] = $this->groupIn($context, $competition, 2, 'Grupo A');
        ['group' => $playing] = $this->groupIn($context, $competition, 2, 'Grupo B');
        $this->checkInGroup($context, $competition, $finished);
        $this->finishOpenGames($context, $finished);
        $this->travel(1)->seconds();
        $this->checkInGroup($context, $competition, $playing);
        $this->assertNotNull($playing->fresh()->playing_table_id);

        [$late] = $context->createPlayers(1);
        $context->registerPlayer($competition, $late);
        $this->travel(1)->seconds();
        $context->assignPlayerToGroupViaApi($finished, $late)->assertCreated();
        $this->checkIn($context, $competition, $late)->assertOk();

        $finished->refresh();
        $this->assertNull($finished->playing_table_id);
        $this->assertNotNull($finished->table_queued_at);
        $this->assertTrue($finished->table_queued_at->gt($playing->fresh()->table_queued_at));

        $this->finishOpenGames($context, $playing);

        $this->assertNotNull($finished->fresh()->playing_table_id);
    }

    // --- Cambios de elegibilidad --------------------------------------------

    public function test_waiting_group_that_stops_being_eligible_leaves_the_queue_and_returns_at_the_end(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createTable((int) $competition->tournament_id, 1);
        ['group' => $playing] = $this->groupIn($context, $competition, 2, 'Grupo A');
        ['group' => $first, 'players' => $firstPlayers] = $this->groupIn($context, $competition, 2, 'Grupo B');
        ['group' => $second] = $this->groupIn($context, $competition, 2, 'Grupo C');
        // Cuarto grupo sin acreditar para admitir dos clasificados sin alterar la cola.
        $this->groupIn($context, $competition, 2, 'Grupo D');

        $this->checkInGroup($context, $competition, $playing);
        $this->travel(1)->seconds();
        $this->checkInGroup($context, $competition, $first);
        $this->travel(1)->seconds();
        $this->checkInGroup($context, $competition, $second);

        $this->undoCheckIn($context, $competition, $firstPlayers[0])->assertOk();
        $this->assertNull($first->fresh()->table_queued_at);

        $this->travel(1)->seconds();
        $this->checkIn($context, $competition, $firstPlayers[0])->assertOk();
        $this->assertTrue($first->fresh()->table_queued_at->gt($second->fresh()->table_queued_at));

        $this->finishOpenGames($context, $playing);

        $this->assertNotNull($second->fresh()->playing_table_id);
        $this->assertNull($first->fresh()->playing_table_id);
    }

    public function test_playing_group_keeps_its_table_when_it_stops_being_eligible(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $table = $this->createTable((int) $competition->tournament_id, 1);
        ['group' => $group, 'players' => $players] = $this->groupIn($context, $competition, 3);
        $this->checkInAll($context, $competition);
        $queuedAt = $group->fresh()->table_queued_at;

        $this->undoCheckIn($context, $competition, $players[2])->assertOk();

        $group->refresh();
        $this->assertSame($table->id, (int) $group->playing_table_id);
        $this->assertEquals($queuedAt, $group->table_queued_at);
    }

    public function test_finishing_a_group_clears_its_check_in_exception_and_audits_it(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createTable((int) $competition->tournament_id, 1);
        ['group' => $group] = $this->groupIn($context, $competition, 2);
        $this->checkInAll($context, $competition);
        $grantedAt = now()->subMinute()->startOfSecond();
        $group->forceFill(['check_in_exception_at' => $grantedAt])->save();

        $this->finishOpenGames($context, $group);

        $group->refresh();
        $this->assertNull($group->check_in_exception_at);
        $this->assertNull($group->check_in_exception_by);

        $activity = $this->lastActivity(AuditAction::GROUP_CHECK_IN_EXCEPTION_REVOKED);
        $this->assertSame($group->id, $activity->subject_id);
        $this->assertSame($grantedAt->toISOString(), data_get($activity->properties, 'old.check_in_exception_at'));
        $this->assertSame([
            'group_id' => $group->id,
            'group_name' => 'Grupo A',
            'trigger' => 'group_finished',
            'was_queued' => false,
            'remains_queued' => false,
        ], data_get($activity->properties, 'summary'));
    }

    public function test_group_with_check_in_exception_and_disputable_games_is_assigned(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $table = $this->createTable((int) $competition->tournament_id, 1);
        ['group' => $group, 'players' => $players] = $this->groupIn($context, $competition, 3);
        $group->forceFill(['check_in_exception_at' => now()])->save();

        $this->checkIn($context, $competition, $players[0])->assertOk();
        $this->assertNull($group->fresh()->playing_table_id, 'Sin partidos disputables no entra a la cola.');

        $this->checkIn($context, $competition, $players[1])->assertOk();

        $this->assertSame($table->id, (int) $group->fresh()->playing_table_id);
        $this->assertTrue(data_get($this->lastActivity(AuditAction::GROUP_PLAYING_TABLE_ASSIGNED)->properties, 'summary.check_in_exception'));
    }

    // --- Pausa y reanudación ------------------------------------------------

    public function test_pause_keeps_playing_groups_and_frees_tables_without_assigning_them(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $tournament = $competition->tournament;
        $table = $this->createTable($tournament->id, 1);
        ['group' => $playing] = $this->groupIn($context, $competition, 3, 'Grupo A');
        ['group' => $waiting] = $this->groupIn($context, $competition, 2, 'Grupo B');
        ['group' => $joining] = $this->groupIn($context, $competition, 2, 'Grupo C');
        // Cuarto grupo sin acreditar para admitir dos clasificados sin alterar la cola.
        $this->groupIn($context, $competition, 2, 'Grupo D');
        $this->checkInGroup($context, $competition, $playing);
        $this->travel(1)->seconds();
        $this->checkInGroup($context, $competition, $waiting);

        $tournament->forceFill(['table_assignment_paused_at' => now()])->save();
        $this->travel(1)->seconds();
        $this->checkInGroup($context, $competition, $joining);

        $this->assertSame($table->id, (int) $playing->fresh()->playing_table_id);
        $this->assertNotNull($joining->fresh()->table_queued_at, 'La cola se sigue actualizando en pausa.');

        $this->finishOpenGames($context, $playing);

        $this->assertNull($playing->fresh()->playing_table_id);
        $this->assertNull($waiting->fresh()->playing_table_id);
        $this->assertNull($joining->fresh()->playing_table_id);

        $tournament->forceFill(['table_assignment_paused_at' => null])->save();
        $outcome = app(ReconcileTournamentTableAllocationAction::class)($tournament, TableAllocationTrigger::Resume);

        $this->assertSame([$waiting->id], $outcome['assigned']);
        $this->assertSame($table->id, (int) $waiting->fresh()->playing_table_id);
        $this->assertSame('resume', data_get($this->lastActivity(AuditAction::GROUP_PLAYING_TABLE_ASSIGNED)->properties, 'summary.trigger'));
    }

    // --- Idempotencia -------------------------------------------------------

    public function test_reconciling_again_without_changes_is_a_no_op(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createTable((int) $competition->tournament_id, 1);
        ['group' => $playing] = $this->groupIn($context, $competition, 2, 'Grupo A');
        ['group' => $waiting] = $this->groupIn($context, $competition, 2, 'Grupo B');
        $this->checkInAll($context, $competition);

        $snapshot = fn (): array => Group::query()->orderBy('id')->get()
            ->map(fn (Group $group): string => json_encode($group->only(['id', 'playing_table_id', 'table_queued_at', 'table_assigned_at', 'updated_at'])))
            ->all();
        $before = $snapshot();
        $activities = Activity::query()->count();

        $this->travel(1)->minutes();
        $reconcile = app(ReconcileTournamentTableAllocationAction::class);
        $first = $reconcile($competition->tournament);
        $second = $reconcile($competition->tournament);

        $this->assertSame(['assigned' => [], 'released' => []], $first);
        $this->assertSame(['assigned' => [], 'released' => []], $second);
        $this->assertSame($before, $snapshot());
        $this->assertSame($activities, Activity::query()->count());
        $this->assertNotNull($playing->fresh()->playing_table_id);
        $this->assertNotNull($waiting->fresh()->table_queued_at);
    }

    // --- Aislamiento entre categorías y torneo -----------------------------

    public function test_bracket_in_one_category_does_not_block_other_categories(): void
    {
        $context = $this->tournamentContext();
        $finishedCategory = $context->createCompetition();
        $tournament = $finishedCategory->tournament;
        $otherCategory = $this->singlesIn($context, $tournament);
        $table = $this->createTable($tournament->id, 1);

        ['group' => $finishedGroup] = $this->groupIn($context, $finishedCategory, 2, 'Grupo A');
        ['group' => $otherGroup] = $this->groupIn($context, $otherCategory, 2, 'Grupo B');
        $this->checkInAll($context, $finishedCategory);
        $this->travel(1)->seconds();
        $this->checkInAll($context, $otherCategory);
        $this->finishOpenGames($context, $finishedGroup);

        $this->assertSame($table->id, (int) $otherGroup->fresh()->playing_table_id, 'Finalizar una categoría no detiene la cola.');

        $context->createBracket($finishedCategory, 2)->assertCreated();

        $this->assertSame($table->id, (int) $otherGroup->fresh()->playing_table_id);

        $this->finishOpenGames($context, $otherGroup);
        ['group' => $newGroup] = $this->groupIn($context, $otherCategory, 2, 'Grupo C');
        $this->checkInAll($context, $otherCategory);

        $this->assertSame($table->id, (int) $newGroup->fresh()->playing_table_id);
    }

    public function test_finished_tournament_receives_no_assignments(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $tournament = $competition->tournament;
        $this->createTable($tournament->id, 1);
        ['group' => $group] = $this->groupIn($context, $competition, 2);
        CompetitionEntryMember::query()->where('competition_id', $competition->id)->update(['checked_in_at' => now()]);
        $tournament->update(['status' => TournamentStatus::Finished]);

        $outcome = app(ReconcileTournamentTableAllocationAction::class)($tournament);

        $this->assertSame(['assigned' => [], 'released' => []], $outcome);
        $this->assertNull($group->fresh()->playing_table_id);
        $this->assertNull($group->fresh()->table_queued_at);
    }

    public function test_regeneration_releases_only_the_tables_of_its_category(): void
    {
        $context = $this->tournamentContext();
        $regenerated = $context->createCompetition();
        $tournament = $regenerated->tournament;
        $other = $this->singlesIn($context, $tournament);
        $this->createTable($tournament->id, 1);
        $this->createTable($tournament->id, 2);

        ['group' => $otherGroup] = $this->groupIn($context, $other, 2, 'Grupo X');
        $this->checkInAll($context, $other);
        $otherTableId = (int) $otherGroup->fresh()->playing_table_id;

        $context->registerPlayers($regenerated, $context->createPlayers(4));
        $context->generateRandomGroups($regenerated, 2)->assertCreated();
        $this->checkInAll($context, $regenerated);

        $oldGroup = Group::query()->where('competition_id', $regenerated->id)->whereNotNull('playing_table_id')->firstOrFail();
        $releasedTableId = (int) $oldGroup->playing_table_id;

        $context->regenerateRandomGroups($regenerated, 1)->assertCreated();

        $released = $this->lastActivity(AuditAction::GROUP_PLAYING_TABLE_RELEASED);
        $this->assertSame($oldGroup->id, $released->subject_id);
        $this->assertSame('regenerated', data_get($released->properties, 'summary.reason'));
        $this->assertSame('regeneration', data_get($released->properties, 'summary.trigger'));

        $this->assertSame($otherTableId, (int) $otherGroup->fresh()->playing_table_id);
        $newGroup = Group::query()->where('competition_id', $regenerated->id)->firstOrFail();
        $this->assertSame($releasedTableId, (int) $newGroup->playing_table_id);
        $this->assertSame('regeneration', data_get($this->lastActivity(AuditAction::GROUP_PLAYING_TABLE_ASSIGNED)->properties, 'summary.trigger'));
    }

    public function test_team_groups_are_ignored(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createTeamCompetition();
        $this->createTable((int) $competition->tournament_id, 1);
        $entries = $context->registerTeams($competition, 2, 4);
        $group = $context->createGroupWithEntries($competition, $entries);
        $context->generateTeamRoundRobin($group)->assertCreated();
        CompetitionEntryMember::query()->where('competition_id', $competition->id)->update(['checked_in_at' => now()]);

        app(ReconcileTournamentTableAllocationAction::class)($competition->tournament);

        $this->assertNull($group->fresh()->playing_table_id);
        $this->assertNull($group->fresh()->table_queued_at);
    }

    // --- Mesas ----------------------------------------------------------------

    public function test_assigned_table_cannot_be_deactivated_or_deleted(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $table = $this->createTable((int) $competition->tournament_id, 1);
        $this->groupIn($context, $competition, 2);
        $this->checkInAll($context, $competition);

        $this->putJson($context->apiUrl("tournaments/{$competition->tournament_id}/playing-tables/{$table->id}"), ['active' => false])
            ->assertUnprocessable()
            ->assertJsonPath('errors.playing_table.0', 'No se puede desactivar la mesa porque está asignada a un grupo. Usá “Reportar falla”.');

        $this->deleteJson($context->apiUrl("tournaments/{$competition->tournament_id}/playing-tables/{$table->id}"))
            ->assertUnprocessable()
            ->assertJsonPath('errors.playing_table.0', 'No se puede eliminar la mesa porque está asignada a un grupo.');
    }

    public function test_reactivating_a_table_assigns_it_to_the_first_waiting_group(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $table = $this->createTable((int) $competition->tournament_id, 1, ['active' => false]);
        ['group' => $group] = $this->groupIn($context, $competition, 2);
        $this->checkInAll($context, $competition);
        $this->assertNull($group->fresh()->playing_table_id);
        $this->assertNotNull($group->fresh()->table_queued_at);

        $this->putJson($context->apiUrl("tournaments/{$competition->tournament_id}/playing-tables/{$table->id}"), ['active' => true])
            ->assertOk();

        $this->assertSame($table->id, (int) $group->fresh()->playing_table_id);
    }

    // --- Recuperación ante errores ------------------------------------------

    public function test_reconciler_failure_is_logged_and_does_not_revert_the_operation(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createTable((int) $competition->tournament_id, 1);
        ['group' => $group, 'players' => $players] = $this->groupIn($context, $competition, 2);

        $this->app->bind(ReconcileTournamentTableAllocationAction::class, function (): never {
            throw new RuntimeException('Fallo simulado');
        });
        Log::spy();

        $this->checkIn($context, $competition, $players[0])->assertOk();
        $this->checkIn($context, $competition, $players[1])->assertOk();

        Log::shouldHaveReceived('error')
            ->withArgs(fn (string $message, array $context): bool => $message === TableAllocationScheduler::FAILURE_LOG_MESSAGE
                && $context['tournament_id'] === (int) $competition->tournament_id
                && $context['trigger'] === 'automatic'
                && $context['exception'] instanceof RuntimeException)
            ->twice();

        $this->assertSame(2, CompetitionEntryMember::query()->where('competition_id', $competition->id)->whereNotNull('checked_in_at')->count());
        $this->assertNull($group->fresh()->table_queued_at);

        // La siguiente reconciliación recalcula todo el torneo y corrige el estado.
        $this->app->offsetUnset(ReconcileTournamentTableAllocationAction::class);
        $outcome = TableAllocationScheduler::run((int) $competition->tournament_id, TableAllocationTrigger::ManualRecalculation);

        $this->assertSame([$group->id], $outcome['assigned']);
        $this->assertNotNull($group->fresh()->playing_table_id);
    }

    // --- Helpers --------------------------------------------------------------

    /**
     * @return array{group: Group, players: array<int, Player>, games: Collection<int, Game>}
     */
    private function groupIn(TournamentTestContext $context, Competition $competition, int $playerCount, string $name = 'Grupo A'): array
    {
        $players = $context->createPlayers($playerCount);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players, $name);
        $context->generateRoundRobin($group)->assertCreated();

        return [
            'group' => $group,
            'players' => $players,
            'games' => Game::query()->where('group_id', $group->id)->orderBy('id')->get(),
        ];
    }

    /**
     * @return array{group: Group, players: array<int, Player>}
     */
    private function doublesGroupIn(TournamentTestContext $context, Competition $competition, int $pairCount): array
    {
        $players = $context->createPlayers($pairCount * 2);
        $entries = $context->registerPairs($competition, array_chunk($players, 2));
        $group = $context->createGroupWithEntries($competition, $entries, 'Grupo D');
        $context->generateRoundRobin($group)->assertCreated();

        return ['group' => $group, 'players' => $players];
    }

    private function singlesIn(TournamentTestContext $context, Tournament $tournament): Competition
    {
        return $this->moveToTournament($context->createCompetition(), $tournament);
    }

    private function doublesIn(TournamentTestContext $context, Tournament $tournament): Competition
    {
        return $this->moveToTournament($context->createDoublesCompetition(), $tournament);
    }

    private function moveToTournament(Competition $competition, Tournament $tournament): Competition
    {
        $orphan = $competition->tournament_id;
        $competition->update(['tournament_id' => $tournament->id]);
        Tournament::query()->whereKey($orphan)->delete();

        return $competition->fresh('tournament');
    }

    private function createTableViaApi(Tournament $tournament, int $number): int
    {
        return (int) $this->postJson("/api/v1/tournaments/{$tournament->id}/playing-tables", ['number' => $number])
            ->assertCreated()
            ->json('data.id');
    }

    private function checkInAll(TournamentTestContext $context, Competition $competition): void
    {
        $this->postJson($context->apiUrl("competitions/{$competition->id}/check-in/bulk"), [
            'action' => 'mark_all_present',
        ])->assertOk();
    }

    private function checkInGroup(TournamentTestContext $context, Competition $competition, Group $group): void
    {
        $playerIds = CompetitionEntryMember::query()
            ->whereIn('competition_entry_id', $group->groupEntries()->pluck('competition_entry_id'))
            ->pluck('player_id');

        foreach (Player::query()->whereIn('id', $playerIds)->get() as $player) {
            $this->checkIn($context, $competition, $player)->assertOk();
        }
    }

    private function checkIn(TournamentTestContext $context, Competition $competition, Player $player): TestResponse
    {
        $member = $this->memberFor($competition, $player);

        return $this->postJson($context->apiUrl("competitions/{$competition->id}/check-in/members/{$member->id}"));
    }

    private function undoCheckIn(TournamentTestContext $context, Competition $competition, Player $player): TestResponse
    {
        $member = $this->memberFor($competition, $player);

        return $this->deleteJson($context->apiUrl("competitions/{$competition->id}/check-in/members/{$member->id}"));
    }

    private function memberFor(Competition $competition, Player $player): CompetitionEntryMember
    {
        return CompetitionEntryMember::query()
            ->where('competition_id', $competition->id)
            ->where('player_id', $player->id)
            ->firstOrFail();
    }

    private function withdraw(TournamentTestContext $context, Group $group, Player $player): void
    {
        $this->postJson($context->apiUrl("groups/{$group->id}/player-status"), [
            'player_id' => $player->id,
            'status' => GroupPlayerStatus::Withdrawn->value,
        ])->assertCreated();
    }

    private function finishOpenGames(TournamentTestContext $context, Group $group): void
    {
        $games = Game::query()
            ->where('group_id', $group->id)
            ->whereIn('status', [GameStatus::Pending, GameStatus::InProgress])
            ->orderBy('id')
            ->get();

        foreach ($games as $game) {
            $context->finishGameByEntryViaApi($game, (int) $game->entry1_id)->assertSuccessful();
        }
    }

    private function lastActivity(AuditAction $action): Activity
    {
        return Activity::query()
            ->where('description', $action->value)
            ->latest('id')
            ->firstOrFail();
    }
}
