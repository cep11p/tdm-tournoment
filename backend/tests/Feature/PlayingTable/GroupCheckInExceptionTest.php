<?php

namespace Tests\Feature\PlayingTable;

use App\Enums\AuditAction;
use App\Enums\GameStatus;
use App\Enums\TournamentStatus;
use App\Models\Competition;
use App\Models\CompetitionEntryMember;
use App\Models\Game;
use App\Models\Group;
use App\Models\Player;
use App\Models\Tournament;
use App\Models\User;
use App\Support\Group\GroupPlayingTableGuard;
use App\Support\PlayingTable\TableAllocationSnapshot;
use Illuminate\Support\Collection;
use Illuminate\Testing\TestResponse;
use Spatie\Activitylog\Models\Activity;
use Tests\Support\GroupPlayingTableTestSetup;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

/**
 * Habilitación excepcional por grupo y restricción de la carga de sets
 * (TABLES-3, etapa 5, reglas 4 a 9).
 */
class GroupCheckInExceptionTest extends TestCase
{
    use GroupPlayingTableTestSetup;

    private const SET_BLOCKED = 'No se puede cargar el resultado: el grupo está habilitado excepcionalmente y hay participantes sin acreditar en este partido.';

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    // --- Habilitar ----------------------------------------------------------

    public function test_granting_lets_a_group_with_a_disputable_game_receive_a_table(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context);
        $table = $this->createTable((int) $competition->tournament_id, 1);
        $this->checkIn($context, $competition, $players[0]);
        $this->checkIn($context, $competition, $players[1]);
        $this->assertNull($group->fresh()->playing_table_id, 'Sin la habilitación, falta una acreditación.');

        $response = $this->grant($group, ['reason' => 'Llega tarde por el tránsito.'])->assertOk();

        $group->refresh();
        $user = User::query()->where('keycloak_id', 'test-subject-1')->firstOrFail();
        $this->assertNotNull($group->check_in_exception_at);
        $this->assertSame($user->id, (int) $group->check_in_exception_by);
        $this->assertSame($table->id, (int) $group->playing_table_id);
        $this->assertNull($this->checkedInAt($competition, $players[2]), 'La habilitación no acredita a nadie.');

        $response->assertJsonPath('data.group_id', $group->id)
            ->assertJsonPath('data.state', 'playing')
            ->assertJsonPath('data.playing_table.id', $table->id)
            ->assertJsonPath('data.check_in_exception.granted_at', $group->check_in_exception_at->toISOString())
            ->assertJsonPath('data.check_in_exception.granted_by.id', $user->id)
            ->assertJsonPath('data.missing_check_ins.0.player_ids', [$players[2]->id])
            ->assertJsonPath('data.disputable_game_ids', [$this->gameBetween($context, $group, $players[0], $players[1])->id])
            ->assertJsonPath('data.queue_position', null)
            ->assertJsonPath('data.tournament_paused', false)
            ->assertJsonPath('data.reasons', [])
            ->assertJsonPath('data.warnings', []);

        $activity = $this->lastActivity(AuditAction::GROUP_CHECK_IN_EXCEPTION_GRANTED);
        $this->assertSame('groups', $activity->log_name);
        $this->assertSame($group->id, $activity->subject_id);
        $this->assertSame($user->id, (int) $activity->causer_id);
        $this->assertSame('Llega tarde por el tránsito.', data_get($activity->properties, 'reason'));
        $this->assertSame(['check_in_exception_at' => $group->check_in_exception_at->toISOString()], data_get($activity->properties, 'new'));
        $this->assertSame([
            'group_id' => $group->id,
            'group_name' => 'Grupo A',
            'missing_check_ins' => [[
                'competition_entry_id' => $context->entryIdFor($competition, $players[2]),
                'display_name' => 'Jugador3 Test',
                'player_ids' => [$players[2]->id],
            ]],
            'disputable_games_count' => 1,
        ], data_get($activity->properties, 'summary'));

        $assigned = $this->lastActivity(AuditAction::GROUP_PLAYING_TABLE_ASSIGNED);
        $this->assertTrue(data_get($assigned->properties, 'summary.check_in_exception'));
        $this->assertSame('automatic', data_get($assigned->properties, 'summary.trigger'));
    }

    public function test_granting_twice_returns_the_state_without_auditing_again(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context);
        $this->checkIn($context, $competition, $players[0]);
        $this->grant($group)->assertOk();
        $grantedAt = $group->fresh()->check_in_exception_at;

        $this->grant($group)->assertOk()->assertJsonPath('data.check_in_exception.granted_at', $grantedAt->toISOString());

        $this->assertSame(1, $this->activityCount(AuditAction::GROUP_CHECK_IN_EXCEPTION_GRANTED));
    }

    public function test_group_without_disputable_games_is_granted_but_does_not_enter_the_queue(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context);
        $this->createTable((int) $competition->tournament_id, 1);
        $this->checkIn($context, $competition, $players[0]);

        $this->grant($group)
            ->assertOk()
            ->assertJsonPath('data.state', 'not_ready')
            ->assertJsonPath('data.disputable_game_ids', [])
            ->assertJsonPath('data.reasons.0.code', 'no_disputable_games');

        $group->refresh();
        $this->assertNotNull($group->check_in_exception_at);
        $this->assertNull($group->table_queued_at);
        $this->assertNull($group->playing_table_id);
        $this->assertSame(0, data_get($this->lastActivity(AuditAction::GROUP_CHECK_IN_EXCEPTION_GRANTED)->properties, 'summary.disputable_games_count'));

        // Cuando llega uno de los ausentes, aparece un partido disputable y entra.
        $this->checkIn($context, $competition, $players[1]);

        $this->assertNotNull($group->fresh()->playing_table_id);
    }

    public function test_group_with_a_table_cannot_be_granted(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group] = $this->singlesGroup($context);
        $this->createTable((int) $competition->tournament_id, 1);
        $this->checkInAll($context, $competition);
        $this->assertNotNull($group->fresh()->playing_table_id);

        $this->grant($group)
            ->assertUnprocessable()
            ->assertJsonPath('errors.group.0', 'El grupo ya tiene mesa asignada.');

        $this->assertNull($group->fresh()->check_in_exception_at);
        $this->assertSame(0, $this->activityCount(AuditAction::GROUP_CHECK_IN_EXCEPTION_GRANTED));
    }

    public function test_finished_group_cannot_be_granted(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'games' => $games] = $this->singlesGroup($context, 2);
        $context->finishGameByEntryViaApi($games->first(), (int) $games->first()->entry1_id)->assertSuccessful();

        $this->grant($group)
            ->assertUnprocessable()
            ->assertJsonPath('errors.group.0', 'El grupo no tiene partidos pendientes.');

        $this->assertNull($group->fresh()->check_in_exception_at);
    }

    public function test_group_without_fixture_cannot_be_granted(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(3);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players);

        $this->grant($group)
            ->assertUnprocessable()
            ->assertJsonPath('errors.group.0', 'El grupo no tiene partidos pendientes.');
    }

    public function test_team_group_cannot_be_granted(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createTeamCompetition();
        $group = $context->createGroup($competition);

        $this->grant($group)
            ->assertUnprocessable()
            ->assertJsonPath('errors.group.0', GroupPlayingTableGuard::TABLE_ALLOCATION_GROUP_ONLY_MESSAGE);

        $this->revoke($group)
            ->assertUnprocessable()
            ->assertJsonPath('errors.group.0', GroupPlayingTableGuard::TABLE_ALLOCATION_GROUP_ONLY_MESSAGE);
    }

    public function test_finished_tournament_rejects_grant_and_revoke(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context);
        $this->checkIn($context, $competition, $players[0]);
        $this->checkIn($context, $competition, $players[1]);
        $this->grant($group)->assertOk();
        Tournament::query()->whereKey($competition->tournament_id)->update(['status' => TournamentStatus::Finished->value]);

        $this->grant($group)->assertUnprocessable()->assertJsonValidationErrors('tournament');
        $this->revoke($group)->assertUnprocessable()->assertJsonValidationErrors('tournament');

        $this->assertNotNull($group->fresh()->check_in_exception_at);
    }

    public function test_reason_is_optional_and_limited_to_500_characters(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context);
        $this->checkIn($context, $competition, $players[0]);

        $this->grant($group, ['reason' => str_repeat('a', 501)])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('reason');
        $this->assertNull($group->fresh()->check_in_exception_at);

        $this->grant($group, ['reason' => null])->assertOk();
        $this->assertNull(data_get($this->lastActivity(AuditAction::GROUP_CHECK_IN_EXCEPTION_GRANTED)->properties, 'reason'));
    }

    public function test_grant_and_revoke_require_session_and_groups_manage(): void
    {
        $context = $this->tournamentContext();
        ['group' => $group] = $this->singlesGroup($context);
        $this->flushHeaders();

        foreach (['POST', 'DELETE'] as $method) {
            $this->tableRequest($method, "groups/{$group->id}/check-in-exception", null)->assertUnauthorized();
            $this->tableRequest($method, "groups/{$group->id}/check-in-exception", ['scorekeeper'])->assertForbidden();
            $this->tableRequest($method, "groups/{$group->id}/check-in-exception", ['player'])->assertForbidden();
            $this->tableRequest($method, 'groups/999999/check-in-exception')->assertNotFound();
        }

        $this->assertNull($group->fresh()->check_in_exception_at);
    }

    // --- Revocar ------------------------------------------------------------

    public function test_revoking_a_waiting_group_that_needs_the_exception_removes_it_from_the_queue(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context);
        $this->checkIn($context, $competition, $players[0]);
        $this->checkIn($context, $competition, $players[1]);
        $this->grant($group)->assertOk()->assertJsonPath('data.state', 'waiting')->assertJsonPath('data.queue_position', 1);
        $granted = $group->fresh();

        $this->revoke($group, ['reason' => 'No se presentó.'])
            ->assertOk()
            ->assertJsonPath('data.state', 'not_ready')
            ->assertJsonPath('data.check_in_exception', null)
            ->assertJsonPath('data.queued_at', null)
            ->assertJsonPath('data.reasons.0.code', 'pending_check_in');

        $group->refresh();
        $this->assertNull($group->check_in_exception_at);
        $this->assertNull($group->check_in_exception_by);
        $this->assertNull($group->table_queued_at);
        $this->assertNull($this->checkedInAt($competition, $players[2]));

        $activity = $this->lastActivity(AuditAction::GROUP_CHECK_IN_EXCEPTION_REVOKED);
        $this->assertSame('groups', $activity->log_name);
        $this->assertSame($group->id, $activity->subject_id);
        $this->assertNotNull($activity->causer_id);
        $this->assertSame('No se presentó.', data_get($activity->properties, 'reason'));
        $this->assertSame([
            'check_in_exception_at' => $granted->check_in_exception_at->toISOString(),
            'check_in_exception_by' => (int) $granted->check_in_exception_by,
        ], data_get($activity->properties, 'old'));
        $this->assertSame([
            'group_id' => $group->id,
            'group_name' => 'Grupo A',
            'trigger' => 'manual',
            'was_queued' => true,
            'remains_queued' => false,
        ], data_get($activity->properties, 'summary'));
    }

    public function test_revoking_a_waiting_group_that_meets_the_normal_rule_keeps_its_priority(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context);
        $this->checkIn($context, $competition, $players[0]);
        $this->checkIn($context, $competition, $players[1]);
        $this->grant($group)->assertOk();
        $queuedAt = $group->fresh()->table_queued_at;
        $this->checkIn($context, $competition, $players[2]);

        $this->revoke($group)
            ->assertOk()
            ->assertJsonPath('data.state', 'waiting')
            ->assertJsonPath('data.queue_position', 1)
            ->assertJsonPath('data.queued_at', $queuedAt->toISOString());

        $this->assertEquals($queuedAt, $group->fresh()->table_queued_at);
        $summary = data_get($this->lastActivity(AuditAction::GROUP_CHECK_IN_EXCEPTION_REVOKED)->properties, 'summary');
        $this->assertTrue($summary['was_queued']);
        $this->assertTrue($summary['remains_queued']);
    }

    public function test_revoking_a_group_outside_the_queue_reports_it(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context);
        $this->checkIn($context, $competition, $players[0]);
        $this->grant($group)->assertOk();

        $this->revoke($group)->assertOk()->assertJsonPath('data.state', 'not_ready');

        $summary = data_get($this->lastActivity(AuditAction::GROUP_CHECK_IN_EXCEPTION_REVOKED)->properties, 'summary');
        $this->assertFalse($summary['was_queued']);
        $this->assertFalse($summary['remains_queued']);
    }

    public function test_revoking_with_a_table_assigned_is_rejected_and_the_group_keeps_playing(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context);
        $table = $this->createTable((int) $competition->tournament_id, 1);
        $this->checkIn($context, $competition, $players[0]);
        $this->checkIn($context, $competition, $players[1]);
        $this->grant($group)->assertOk()->assertJsonPath('data.state', 'playing');

        $this->revoke($group)
            ->assertUnprocessable()
            ->assertJsonPath('errors.group.0', 'No se puede revocar la habilitación porque el grupo ya tiene mesa asignada.');

        $group->refresh();
        $this->assertNotNull($group->check_in_exception_at);
        $this->assertSame($table->id, (int) $group->playing_table_id);
        $this->assertSame(0, $this->activityCount(AuditAction::GROUP_CHECK_IN_EXCEPTION_REVOKED));
    }

    public function test_revoking_without_an_exception_is_rejected(): void
    {
        $context = $this->tournamentContext();
        ['group' => $group] = $this->singlesGroup($context);

        $this->revoke($group)
            ->assertUnprocessable()
            ->assertJsonPath('errors.group.0', 'El grupo no tiene una habilitación excepcional.');
    }

    public function test_revoking_runs_the_reconciliation_after_commit(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        ['group' => $ready] = $this->singlesGroup($context, 3, $competition, 'Grupo A');
        ['group' => $exceptional, 'players' => $players] = $this->singlesGroup($context, 3, $competition, 'Grupo B');
        $this->checkInAll($context, $competition);
        $this->uncheck($competition, $players[2]);
        $this->grant($exceptional)->assertOk()->assertJsonPath('data.state', 'waiting');

        // Mesa creada sin pasar por la API: nadie reconcilió todavía.
        $table = $this->createTable((int) $competition->tournament_id, 1);
        $this->assertNull($ready->fresh()->playing_table_id);

        $this->revoke($exceptional)->assertOk();

        $this->assertSame($table->id, (int) $ready->fresh()->playing_table_id);
        $this->assertNull($exceptional->fresh()->table_queued_at);
    }

    // --- Limpieza al finalizar ------------------------------------------------

    public function test_finishing_the_group_clears_the_exception_once(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context);
        $table = $this->createTable((int) $competition->tournament_id, 1);
        $this->checkIn($context, $competition, $players[0]);
        $this->checkIn($context, $competition, $players[1]);
        $this->grant($group)->assertOk();
        $game = $this->gameBetween($context, $group, $players[0], $players[1]);
        $context->finishGameByEntryViaApi($game, (int) $game->entry1_id)->assertSuccessful();
        $this->assertSame($table->id, (int) $group->fresh()->playing_table_id);

        $this->withdraw($context, $group, $players[2]);

        $group->refresh();
        $this->assertNull($group->playing_table_id);
        $this->assertNull($group->check_in_exception_at);
        $this->assertNull($group->check_in_exception_by);
        $this->assertSame(1, $this->activityCount(AuditAction::GROUP_CHECK_IN_EXCEPTION_REVOKED));
        $summary = data_get($this->lastActivity(AuditAction::GROUP_CHECK_IN_EXCEPTION_REVOKED)->properties, 'summary');
        $this->assertSame('group_finished', $summary['trigger']);
        $this->assertFalse($summary['was_queued']);
        $this->assertFalse($summary['remains_queued']);

        // Una reconciliación posterior no vuelve a auditar.
        $this->postJson("/api/v1/tournaments/{$competition->tournament_id}/playing-tables", ['number' => 2])->assertCreated();
        $this->assertSame(1, $this->activityCount(AuditAction::GROUP_CHECK_IN_EXCEPTION_REVOKED));
    }

    // --- Regla 7: carga de sets -----------------------------------------------

    public function test_singles_set_with_an_absent_participant_is_rejected_while_the_exception_is_active(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context);
        $this->checkIn($context, $competition, $players[0]);
        $this->checkIn($context, $competition, $players[1]);
        $this->grant($group)->assertOk();
        $blocked = $this->gameBetween($context, $group, $players[0], $players[2]);
        $activities = Activity::query()->count();

        $context->recordSet($blocked, 1, 11, 5)
            ->assertUnprocessable()
            ->assertJsonPath('errors.game.0', self::SET_BLOCKED);

        $blocked->refresh();
        $this->assertSame(GameStatus::Pending, $blocked->status);
        $this->assertSame(0, $blocked->sets()->count());
        $this->assertSame($activities, Activity::query()->count(), 'Un set rechazado no audita.');
        $this->assertNull($this->checkedInAt($competition, $players[2]));

        // Un partido sin mesa también se rechaza, y scorekeeper recibe el mismo 422.
        $this->assertNull($group->fresh()->playing_table_id);
        $context->recordSet($blocked, 1, 11, 5, ['scorekeeper'])
            ->assertUnprocessable()
            ->assertJsonPath('errors.game.0', self::SET_BLOCKED);

        // El partido disputable se carga con normalidad.
        $allowed = $this->gameBetween($context, $group, $players[0], $players[1]);
        $context->recordSet($allowed, 1, 11, 5, ['scorekeeper'])->assertSuccessful();
        $this->assertSame(GameStatus::Finished, $allowed->fresh()->status);
    }

    public function test_doubles_set_is_rejected_when_one_pair_member_is_absent(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createDoublesCompetition();
        $players = $context->createPlayers(6);
        $entries = $context->registerPairs($competition, array_chunk($players, 2));
        $group = $context->createGroupWithEntries($competition, $entries);
        $context->generateRoundRobin($group)->assertCreated();
        $this->checkInAll($context, $competition);
        $this->uncheck($competition, $players[5]);
        $this->grant($group)->assertOk();
        $games = Game::query()->where('group_id', $group->id)->get();

        $blocked = $context->findGameBetweenEntries($games, $entries[0]->id, $entries[2]->id);
        $context->recordSet($blocked, 1, 11, 5)
            ->assertUnprocessable()
            ->assertJsonPath('errors.game.0', self::SET_BLOCKED);
        $this->assertSame(0, $blocked->sets()->count());

        $allowed = $context->findGameBetweenEntries($games, $entries[0]->id, $entries[1]->id);
        $context->recordSet($allowed, 1, 11, 5)->assertSuccessful();

        // Al acreditarse el integrante que faltaba, se habilita la carga.
        $this->checkIn($context, $competition, $players[5]);
        $context->recordSet($blocked, 1, 11, 5)->assertSuccessful();
    }

    public function test_rejected_set_does_not_persist_partially_on_an_in_progress_game(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition(setsToWin: 2);
        ['group' => $group, 'players' => $players] = $this->singlesGroup($context, 3, $competition);
        $this->checkIn($context, $competition, $players[0]);
        $this->checkIn($context, $competition, $players[1]);
        $game = $this->gameBetween($context, $group, $players[0], $players[2]);

        // Sin habilitación, la carga no cambia: se puede cargar con un ausente.
        $context->recordSet($game, 1, 11, 5)->assertSuccessful();
        $this->assertSame(GameStatus::InProgress, $game->fresh()->status);

        $this->grant($group)->assertOk();

        $context->recordSet($game, 2, 11, 5)
            ->assertUnprocessable()
            ->assertJsonPath('errors.game.0', self::SET_BLOCKED);

        $game->refresh();
        $this->assertSame(GameStatus::InProgress, $game->status);
        $this->assertSame([1], $game->sets()->pluck('set_number')->all());
        $this->assertNull($game->winner_entry_id);
        $this->assertSame(1, $this->activityCount(AuditAction::GAME_SET_RECORDED));
    }

    public function test_sets_are_recorded_normally_after_the_exception_is_revoked(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context);
        $this->checkIn($context, $competition, $players[0]);
        $this->grant($group)->assertOk();
        $game = $this->gameBetween($context, $group, $players[0], $players[2]);
        $context->recordSet($game, 1, 11, 5)->assertUnprocessable();

        $this->revoke($group)->assertOk();

        $context->recordSet($game, 1, 11, 5)->assertSuccessful();
    }

    public function test_correcting_a_finished_game_is_not_affected_by_the_exception(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context);
        $this->checkIn($context, $competition, $players[0]);
        $this->checkIn($context, $competition, $players[1]);
        $game = $this->gameBetween($context, $group, $players[0], $players[2]);
        $context->recordSet($game, 1, 11, 5)->assertSuccessful();
        $this->assertSame(GameStatus::Finished, $game->fresh()->status);
        $this->grant($group)->assertOk();

        $context->correctResult($game, 'Se invirtió el resultado al cargarlo.', [
            ['player1_score' => 5, 'player2_score' => 11],
        ])->assertSuccessful();

        $this->assertSame((int) $game->entry2_id, (int) $game->fresh()->winner_entry_id);
    }

    // --- Advertencia no_disputable_games ----------------------------------------

    public function test_playing_group_with_exception_and_no_disputable_games_keeps_its_table_and_warns(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $group, 'players' => $players] = $this->singlesGroup($context);
        $table = $this->createTable((int) $competition->tournament_id, 1);
        $this->checkIn($context, $competition, $players[0]);
        $this->checkIn($context, $competition, $players[1]);
        $this->grant($group)->assertOk();
        $game = $this->gameBetween($context, $group, $players[0], $players[1]);
        $context->finishGameByEntryViaApi($game, (int) $game->entry1_id)->assertSuccessful();

        $group->refresh();
        $this->assertSame($table->id, (int) $group->playing_table_id, 'No se libera la mesa por esta condición.');

        $warning = ['code' => 'no_disputable_games', 'group_id' => $group->id, 'playing_table_id' => $table->id];
        $snapshot = TableAllocationSnapshot::forTournament($competition->tournament);
        $this->assertSame([$warning], $snapshot->warnings());
        $this->assertSame([$warning], $snapshot->warningsFor($group->id));
        $this->assertSame('playing', $snapshot->state($group->id));

        // También en el estado del grupo (respuesta de habilitar repetida).
        $this->grant($group)->assertOk()->assertJsonPath('data.warnings', [$warning]);
    }

    public function test_no_disputable_games_warning_requires_table_and_exception(): void
    {
        $context = $this->tournamentContext();
        ['competition' => $competition, 'group' => $waiting, 'players' => $players] = $this->singlesGroup($context);
        $this->checkIn($context, $competition, $players[0]);
        $this->grant($waiting)->assertOk();

        $other = $context->createCompetition();
        $other->update(['tournament_id' => $competition->tournament_id]);
        ['group' => $playing, 'players' => $otherPlayers] = $this->singlesGroup($context, 3, $other->fresh(), 'Grupo B');
        $this->createTable((int) $competition->tournament_id, 1);
        $this->checkInAll($context, $other);
        $this->assertNotNull($playing->fresh()->playing_table_id);
        // Sin habilitación: deshacer una acreditación mientras juega no advierte.
        $this->uncheck($other, $otherPlayers[0]);

        $snapshot = TableAllocationSnapshot::forTournament($competition->tournament->fresh());
        $this->assertSame([], $snapshot->warnings());
    }

    // --- Helpers --------------------------------------------------------------

    /**
     * @return array{competition: Competition, group: Group, players: array<int, Player>, games: Collection<int, Game>}
     */
    private function singlesGroup(
        TournamentTestContext $context,
        int $playerCount = 3,
        ?Competition $competition = null,
        string $name = 'Grupo A',
    ): array {
        $competition ??= $context->createCompetition();
        $players = $context->createPlayers($playerCount);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players, $name);
        $context->generateRoundRobin($group)->assertCreated();

        return [
            'competition' => $competition,
            'group' => $group,
            'players' => $players,
            'games' => Game::query()->where('group_id', $group->id)->orderBy('id')->get(),
        ];
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    private function grant(Group $group, array $payload = []): TestResponse
    {
        return $this->postJson("/api/v1/groups/{$group->id}/check-in-exception", $payload);
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    private function revoke(Group $group, array $payload = []): TestResponse
    {
        return $this->deleteJson("/api/v1/groups/{$group->id}/check-in-exception", $payload);
    }

    private function checkIn(TournamentTestContext $context, Competition $competition, Player $player): void
    {
        $member = $this->memberFor($competition, $player);

        $this->postJson($context->apiUrl("competitions/{$competition->id}/check-in/members/{$member->id}"))->assertOk();
    }

    private function checkInAll(TournamentTestContext $context, Competition $competition): void
    {
        $this->postJson($context->apiUrl("competitions/{$competition->id}/check-in/bulk"), [
            'action' => 'mark_all_present',
        ])->assertOk();
    }

    /**
     * Deshace la acreditación por la API (dispara la reconciliación).
     */
    private function uncheck(Competition $competition, Player $player): void
    {
        $member = $this->memberFor($competition, $player);

        $this->deleteJson("/api/v1/competitions/{$competition->id}/check-in/members/{$member->id}")->assertOk();
    }

    private function withdraw(TournamentTestContext $context, Group $group, Player $player): void
    {
        $this->postJson($context->apiUrl("groups/{$group->id}/player-status"), [
            'player_id' => $player->id,
            'status' => 'withdrawn',
        ])->assertSuccessful();
    }

    private function memberFor(Competition $competition, Player $player): CompetitionEntryMember
    {
        return CompetitionEntryMember::query()
            ->where('competition_id', $competition->id)
            ->where('player_id', $player->id)
            ->firstOrFail();
    }

    private function checkedInAt(Competition $competition, Player $player): mixed
    {
        return $this->memberFor($competition, $player)->checked_in_at;
    }

    private function gameBetween(TournamentTestContext $context, Group $group, Player $left, Player $right): Game
    {
        return $context->findGameBetween(Game::query()->where('group_id', $group->id)->get(), $left, $right);
    }

    private function lastActivity(AuditAction $action): Activity
    {
        return Activity::query()->where('description', $action->value)->latest('id')->firstOrFail();
    }

    private function activityCount(AuditAction $action): int
    {
        return Activity::query()->where('description', $action->value)->count();
    }
}
