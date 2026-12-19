<?php

namespace Tests\Feature\PlayingTable;

use App\Enums\TournamentStatus;
use App\Models\Competition;
use App\Models\Game;
use App\Models\Group;
use App\Models\Player;
use App\Models\Tournament;
use App\Support\Group\GroupPlayingTableGuard;
use Illuminate\Support\Facades\DB;
use Spatie\Activitylog\Models\Activity;
use Tests\Support\GroupPlayingTableTestSetup;
use Tests\Support\TableAllocationTestHelpers;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

/**
 * Lecturas de la asignación de mesas (TABLES-3, etapa 6): vista general
 * (`table-allocation`), estado del grupo (`table-status`), permisos y rutas
 * de la versión manual eliminadas.
 */
class TableAllocationReadTest extends TestCase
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

    // --- Vista general --------------------------------------------------------

    public function test_overview_contract_with_tables_queue_blocked_and_not_ready_groups(): void
    {
        $active = $this->createTable($this->tournament->id, 1, ['sort_order' => 2]);
        $inactive = $this->createTable($this->tournament->id, 2, ['sort_order' => 1, 'active' => false]);

        $playing = $this->singlesGroup([0, 1], 'Grupo A');
        $waiting = $this->singlesGroup([5, 6], 'Grupo B');
        $this->checkInEveryone($this->context, $this->singles);

        $this->travel(1)->seconds();
        $blocked = $this->doublesGroup([[0, 2], [3, 4]], 'Grupo D');
        $this->checkInEveryone($this->context, $this->doubles);

        // Sin acreditar: no listo. Sin fixture: no aparece (no tiene partidos abiertos).
        $notReady = $this->singlesGroup([7, 8], 'Grupo C');
        $this->context->registerPlayers($this->singles, [$this->players[9], $this->players[10]]);
        $this->context->createGroupWithPlayers($this->singles, [$this->players[9], $this->players[10]], 'Grupo F');

        $playing->refresh();
        $waiting->refresh();
        $blocked->refresh();
        $this->assertSame($active->id, (int) $playing->playing_table_id);

        $notReadyEntry = $this->entryIdOf($this->singles, $this->players[7]);
        $otherNotReadyEntry = $this->entryIdOf($this->singles, $this->players[8]);

        $this->tableAllocation($this->tournament->id)
            ->assertOk()
            ->assertExactJson([
                'data' => [
                    'tournament_id' => $this->tournament->id,
                    'paused' => false,
                    'paused_at' => null,
                    'tables' => [
                        [
                            'id' => $inactive->id, 'number' => 2, 'display_name' => 'Mesa 2',
                            'active' => false, 'group' => null,
                        ],
                        [
                            'id' => $active->id, 'number' => 1, 'display_name' => 'Mesa 1', 'active' => true,
                            'group' => [
                                'id' => $playing->id,
                                'name' => 'Grupo A',
                                'competition_id' => $this->singles->id,
                                'competition_name' => $this->singles->name,
                                'assigned_at' => $playing->table_assigned_at->toISOString(),
                                'check_in_exception' => false,
                                'open_games_count' => 1,
                                'disputable_games_count' => 1,
                            ],
                        ],
                    ],
                    'queue' => [
                        [
                            'position' => 1,
                            'group_id' => $waiting->id,
                            'group_name' => 'Grupo B',
                            'competition_id' => $this->singles->id,
                            'competition_name' => $this->singles->name,
                            'queued_at' => $waiting->table_queued_at->toISOString(),
                            'state' => 'waiting',
                            'check_in_exception' => false,
                            'busy_players' => [],
                        ],
                        [
                            'position' => 2,
                            'group_id' => $blocked->id,
                            'group_name' => 'Grupo D',
                            'competition_id' => $this->doubles->id,
                            'competition_name' => $this->doubles->name,
                            'queued_at' => $blocked->table_queued_at->toISOString(),
                            'state' => 'blocked',
                            'check_in_exception' => false,
                            'busy_players' => [[
                                'player_id' => $this->players[0]->id,
                                'display_name' => 'Jugador1 Test',
                                'busy_in' => [
                                    'group_id' => $playing->id,
                                    'group_name' => 'Grupo A',
                                    'competition_name' => $this->singles->name,
                                    'playing_table' => ['id' => $active->id, 'number' => 1, 'display_name' => 'Mesa 1'],
                                ],
                            ]],
                        ],
                    ],
                    'not_ready' => [[
                        'group_id' => $notReady->id,
                        'group_name' => 'Grupo C',
                        'competition_id' => $this->singles->id,
                        'competition_name' => $this->singles->name,
                        'check_in_exception' => false,
                        'reasons' => [['code' => 'pending_check_in', 'message' => 'Faltan participantes por acreditar.']],
                        'missing_check_ins' => [
                            ['competition_entry_id' => $notReadyEntry, 'display_name' => 'Jugador8 Test', 'player_ids' => [$this->players[7]->id]],
                            ['competition_entry_id' => $otherNotReadyEntry, 'display_name' => 'Jugador9 Test', 'player_ids' => [$this->players[8]->id]],
                        ],
                    ]],
                    'warnings' => [],
                ],
            ]);
    }

    public function test_overview_excludes_finished_groups_and_shows_pause(): void
    {
        $table = $this->createTable($this->tournament->id, 1);
        $finished = $this->singlesGroup([0, 1], 'Grupo A');
        $this->checkInEveryone($this->context, $this->singles);
        $this->finishGroupGames($this->context, $finished);
        $this->tableAllocationOperation($this->tournament->id, 'pause')->assertOk();
        $pausedAt = $this->tournament->fresh()->table_assignment_paused_at->toISOString();

        $this->tableAllocation($this->tournament->id)
            ->assertOk()
            ->assertJsonPath('data.paused', true)
            ->assertJsonPath('data.paused_at', $pausedAt)
            ->assertJsonPath('data.tables.0.id', $table->id)
            ->assertJsonPath('data.tables.0.group', null)
            ->assertJsonPath('data.queue', [])
            ->assertJsonPath('data.not_ready', []);
    }

    public function test_overview_reports_conflicts_between_playing_groups_as_warnings(): void
    {
        [$one, $two] = [$this->createTable($this->tournament->id, 1), $this->createTable($this->tournament->id, 2)];
        $singles = $this->singlesGroup([0, 1], 'Grupo A');
        $doubles = $this->doublesGroup([[0, 2], [3, 4]], 'Grupo D');
        $this->checkInEveryone($this->context, $this->singles);
        $this->checkInEveryone($this->context, $this->doubles);

        // Conflicto sobrevenido: los dos grupos juegan con un jugador en común.
        DB::table('groups')->where('id', $doubles->id)->update(['playing_table_id' => $two->id, 'table_assigned_at' => now()]);

        $this->tableAllocation($this->tournament->id)
            ->assertOk()
            ->assertJsonPath('data.warnings', [[
                'code' => 'player_conflict',
                'player_id' => $this->players[0]->id,
                'display_name' => 'Jugador1 Test',
                'group_ids' => [$singles->id, $doubles->id],
            ]])
            ->assertJsonPath('data.tables.0.group.id', $singles->id)
            ->assertJsonPath('data.tables.1.group.id', $doubles->id);

        $this->assertSame($one->id, (int) $singles->fresh()->playing_table_id);
    }

    public function test_overview_is_isolated_by_tournament(): void
    {
        $this->createTable($this->tournament->id, 1);
        $this->singlesGroup([0, 1], 'Grupo A');
        $this->checkInEveryone($this->context, $this->singles);

        $otherContext = $this->tournamentContext();
        $other = $otherContext->createCompetition();
        $otherTable = $this->createTable($other->tournament_id, 1);

        $this->tableAllocation($other->tournament_id)
            ->assertOk()
            ->assertJsonPath('data.tournament_id', $other->tournament_id)
            ->assertJsonPath('data.tables', [[
                'id' => $otherTable->id, 'number' => 1, 'display_name' => 'Mesa 1', 'active' => true, 'group' => null,
            ]])
            ->assertJsonPath('data.queue', [])
            ->assertJsonPath('data.not_ready', []);
    }

    public function test_overview_is_readable_when_the_tournament_is_finished(): void
    {
        $this->createTable($this->tournament->id, 1);
        $this->tournament->update(['status' => TournamentStatus::Finished]);

        $this->tableAllocation($this->tournament->id)->assertOk()->assertJsonPath('data.tournament_id', $this->tournament->id);
    }

    // --- Estado del grupo -----------------------------------------------------

    public function test_group_status_contract_while_playing(): void
    {
        $table = $this->createTable($this->tournament->id, 1);
        $group = $this->singlesGroup([0, 1, 2], 'Grupo A');
        $this->checkInEveryone($this->context, $this->singles);
        $group->refresh();

        $this->tableStatus($group)
            ->assertOk()
            ->assertExactJson([
                'data' => [
                    'group_id' => $group->id,
                    'state' => 'playing',
                    'playing_table' => ['id' => $table->id, 'number' => 1, 'display_name' => 'Mesa 1'],
                    'assigned_at' => $group->table_assigned_at->toISOString(),
                    'queued_at' => $group->table_queued_at->toISOString(),
                    'queue_position' => null,
                    'tournament_paused' => false,
                    'check_in_exception' => null,
                    'missing_check_ins' => [],
                    'disputable_game_ids' => $this->openGameIds($group),
                    'busy_players' => [],
                    'reasons' => [],
                    'warnings' => [],
                ],
            ]);
    }

    public function test_group_status_reflects_waiting_blocked_not_ready_and_finished(): void
    {
        $this->createTable($this->tournament->id, 1);
        $playing = $this->singlesGroup([0, 1], 'Grupo A');
        $waiting = $this->singlesGroup([5, 6], 'Grupo B');
        $this->checkInEveryone($this->context, $this->singles);
        $this->travel(1)->seconds();
        $blocked = $this->doublesGroup([[0, 2], [3, 4]], 'Grupo D');
        $this->checkInEveryone($this->context, $this->doubles);
        $notReady = $this->singlesGroup([7, 8], 'Grupo C');
        // Cuarto grupo sin acreditar para admitir dos clasificados sin alterar la cola.
        $this->singlesGroup([9, 10], 'Grupo E');

        $this->tableStatus($waiting)->assertOk()
            ->assertJsonPath('data.state', 'waiting')
            ->assertJsonPath('data.queue_position', 1)
            ->assertJsonPath('data.playing_table', null)
            ->assertJsonPath('data.busy_players', []);

        $this->tableStatus($blocked)->assertOk()
            ->assertJsonPath('data.state', 'blocked')
            ->assertJsonPath('data.queue_position', 2)
            ->assertJsonPath('data.busy_players.0.player_id', $this->players[0]->id)
            ->assertJsonPath('data.busy_players.0.busy_in.group_id', $playing->id);

        $this->tableStatus($notReady)->assertOk()
            ->assertJsonPath('data.state', 'not_ready')
            ->assertJsonPath('data.queue_position', null)
            ->assertJsonPath('data.queued_at', null)
            ->assertJsonPath('data.reasons', [['code' => 'pending_check_in', 'message' => 'Faltan participantes por acreditar.']])
            ->assertJsonCount(2, 'data.missing_check_ins');

        $this->finishGroupGames($this->context, $playing);

        $this->tableStatus($playing)->assertOk()
            ->assertJsonPath('data.state', 'finished')
            ->assertJsonPath('data.playing_table', null)
            ->assertJsonPath('data.queued_at', null)
            ->assertJsonPath('data.reasons', []);

        // La mesa liberada va al primero de la cola sin jugadores ocupados.
        $this->tableStatus($waiting)->assertOk()->assertJsonPath('data.state', 'playing');
    }

    public function test_group_status_without_fixture_reports_the_reason(): void
    {
        $this->context->registerPlayers($this->singles, [$this->players[0], $this->players[1]]);
        $group = $this->context->createGroupWithPlayers($this->singles, [$this->players[0], $this->players[1]], 'Grupo A');

        $this->tableStatus($group)->assertOk()
            ->assertJsonPath('data.state', 'not_ready')
            ->assertJsonPath('data.reasons.0.code', 'fixture_missing');
    }

    public function test_group_status_shows_the_pause_and_the_exception(): void
    {
        $this->createTable($this->tournament->id, 1);
        $group = $this->singlesGroup([0, 1, 2], 'Grupo A');
        $this->checkInMember($this->context, $this->singles, $this->players[0])->assertOk();
        $this->checkInMember($this->context, $this->singles, $this->players[1])->assertOk();
        $this->tableAllocationOperation($this->tournament->id, 'pause')->assertOk();

        $this->postJson("/api/v1/groups/{$group->id}/check-in-exception")->assertOk();

        $this->tableStatus($group)->assertOk()
            ->assertJsonPath('data.state', 'waiting')
            ->assertJsonPath('data.tournament_paused', true)
            ->assertJsonPath('data.check_in_exception.granted_by.name', 'Usuario de prueba')
            ->assertJsonPath('data.missing_check_ins.0.player_ids', [$this->players[2]->id]);
    }

    public function test_group_status_rejects_groups_outside_the_allocation(): void
    {
        $team = $this->context->createTeamCompetition();
        $knockout = $this->context->createKnockoutDirectCompetition();

        foreach ([$team, $knockout] as $competition) {
            $this->tableStatus($this->context->createGroup($competition))
                ->assertUnprocessable()
                ->assertJsonPath('errors.group.0', GroupPlayingTableGuard::TABLE_ALLOCATION_GROUP_ONLY_MESSAGE);
        }

        $doubles = $this->context->createGroup($this->doubles, 'Grupo D');
        $this->tableStatus($doubles)->assertOk()->assertJsonPath('data.group_id', $doubles->id);
    }

    // --- Permisos, 404 y rutas eliminadas ------------------------------------

    public function test_read_routes_require_session_and_groups_manage(): void
    {
        $group = $this->singlesGroup([0, 1], 'Grupo A');
        $this->flushHeaders();

        $this->tableAllocation($this->tournament->id, null)->assertUnauthorized();
        $this->tableStatus($group, null)->assertUnauthorized();

        foreach (['scorekeeper', 'player'] as $role) {
            $this->tableAllocation($this->tournament->id, [$role])->assertForbidden();
            $this->tableStatus($group, [$role])->assertForbidden();
        }

        $this->tableAllocation($this->tournament->id, ['admin'])->assertOk();
        $this->tableStatus($group, ['admin'])->assertOk();
        $this->assertSame(0, Activity::query()->where('description', 'like', '%table%')->count(), 'Las lecturas no auditan.');
    }

    public function test_read_routes_return_404_for_missing_resources(): void
    {
        $this->tableAllocation(999999)->assertNotFound();
        $this->tableRequest('GET', 'groups/999999/table-status')->assertNotFound();
    }

    public function test_manual_reservation_and_call_routes_no_longer_exist(): void
    {
        $group = $this->singlesGroup([0, 1], 'Grupo A');
        $game = Game::query()->where('group_id', $group->id)->firstOrFail();

        $this->tableRequest('GET', "groups/{$group->id}/playing-table-options")->assertNotFound();
        $this->tableRequest('DELETE', "groups/{$group->id}/playing-table")->assertMethodNotAllowed();
        $this->tableRequest('POST', "games/{$game->id}/call")->assertNotFound();
        $this->tableRequest('DELETE', "games/{$game->id}/call")->assertNotFound();
    }

    public function test_public_resources_do_not_expose_the_group_table(): void
    {
        $this->createTable($this->tournament->id, 1);
        $group = $this->singlesGroup([0, 1], 'Grupo A');
        $this->checkInEveryone($this->context, $this->singles);
        $this->assertNotNull($group->fresh()->playing_table_id);

        $groups = $this->getJson("/api/v1/competitions/{$this->singles->id}/groups")->assertOk();
        $this->assertArrayNotHasKey('playing_table', $groups->json('data.0'));
        $this->assertArrayNotHasKey('playing_table_id', $groups->json('data.0'));

        $catalog = $this->getJson("/api/v1/tournaments/{$this->tournament->id}/playing-tables")->assertOk()->json('data.0');
        $this->assertSame(['id', 'number', 'name', 'display_name', 'active', 'sort_order'], array_keys($catalog));
    }

    // --- Helpers ----------------------------------------------------------------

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

    private function entryIdOf(Competition $competition, Player $player): int
    {
        return (int) DB::table('competition_entry_members')
            ->where('competition_id', $competition->id)
            ->where('player_id', $player->id)
            ->value('competition_entry_id');
    }

    /**
     * @return list<int>
     */
    private function openGameIds(Group $group): array
    {
        return Game::query()
            ->where('group_id', $group->id)
            ->where('is_bye', false)
            ->orderBy('id')
            ->pluck('id')
            ->map(fn (mixed $id): int => (int) $id)
            ->all();
    }
}
