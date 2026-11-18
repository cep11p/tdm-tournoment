<?php

namespace Tests\Support;

use App\Models\Competition;
use App\Models\Game;
use App\Models\Group;
use App\Models\Player;
use App\Models\PlayingTable;
use Illuminate\Support\Collection;
use Illuminate\Testing\TestResponse;

/**
 * Helpers de pruebas de mesas por grupo (TABLES-3): fixture, catálogo y
 * endpoints de administración de la asignación.
 */
trait GroupPlayingTableTestSetup
{
    /**
     * @return array{competition: Competition, group: Group, players: array<int, Player>, games: Collection<int, Game>}
     */
    protected function singlesGroupWithFixture(
        TournamentTestContext $context,
        int $playerCount = 3,
        int $setsToWin = 1,
        string $groupName = 'Grupo A',
    ): array {
        $competition = $context->createCompetition(setsToWin: $setsToWin);
        $players = $context->createPlayers($playerCount);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players, $groupName);
        $context->generateRoundRobin($group)->assertCreated();

        return [
            'competition' => $competition,
            'group' => $group,
            'players' => $players,
            'games' => Game::query()->where('group_id', $group->id)->orderBy('id')->get(),
        ];
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    protected function createTable(int $tournamentId, int $number, array $attributes = []): PlayingTable
    {
        return PlayingTable::factory()->create([
            'tournament_id' => $tournamentId,
            'number' => $number,
            'sort_order' => $number,
            ...$attributes,
        ]);
    }

    /**
     * @param  list<string>|null  $roles  null = sin autenticación
     */
    protected function tableRequest(string $method, string $path, ?array $roles = ['organizer'], array $payload = []): TestResponse
    {
        $headers = $roles === null ? [] : $this->authHeaders($roles);

        return $this->json($method, '/api/v1/'.ltrim($path, '/'), $payload, $headers);
    }

    /**
     * Traslado de un grupo que juega a otra mesa.
     */
    protected function moveTable(Group $group, int $playingTableId, ?array $roles = ['organizer']): TestResponse
    {
        return $this->tableRequest('PUT', "groups/{$group->id}/playing-table", $roles, [
            'playing_table_id' => $playingTableId,
        ]);
    }

    protected function tableStatus(Group $group, ?array $roles = ['organizer']): TestResponse
    {
        return $this->tableRequest('GET', "groups/{$group->id}/table-status", $roles);
    }

    protected function tableAllocation(int $tournamentId, ?array $roles = ['organizer']): TestResponse
    {
        return $this->tableRequest('GET', "tournaments/{$tournamentId}/table-allocation", $roles);
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    protected function reportTableFailure(PlayingTable $table, array $payload = [], ?array $roles = ['organizer']): TestResponse
    {
        return $this->tableRequest('POST', "tournaments/{$table->tournament_id}/playing-tables/{$table->id}/failure", $roles, $payload);
    }

    /**
     * @param  'pause'|'resume'|'recalculate'  $operation
     */
    protected function tableAllocationOperation(int $tournamentId, string $operation, ?array $roles = ['organizer']): TestResponse
    {
        return $this->tableRequest('POST', "tournaments/{$tournamentId}/table-allocation/{$operation}", $roles);
    }
}
