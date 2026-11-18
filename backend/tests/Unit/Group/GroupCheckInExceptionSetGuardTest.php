<?php

namespace Tests\Unit\Group;

use App\Models\Competition;
use App\Models\CompetitionEntryMember;
use App\Models\Game;
use App\Models\Group;
use App\Models\Player;
use App\Support\Group\GroupCheckInExceptionSetGuard;
use App\Support\Group\GroupPlayingTableGuard;
use Illuminate\Validation\ValidationException;
use Tests\TestCase;

/**
 * Regla 7 de TABLES-3: carga de sets en grupos con habilitación excepcional.
 */
class GroupCheckInExceptionSetGuardTest extends TestCase
{
    public function test_without_group_or_exception_nothing_is_checked(): void
    {
        ['competition' => $competition, 'group' => $group, 'game' => $game] = $this->singlesGame();
        $this->assertNull(CompetitionEntryMember::query()->where('competition_id', $competition->id)->value('checked_in_at'));

        GroupCheckInExceptionSetGuard::ensureCanRecordSet($game, null);
        GroupCheckInExceptionSetGuard::ensureCanRecordSet($game, $group);

        $this->addToAssertionCount(1);
    }

    public function test_singles_game_with_both_players_checked_in_passes(): void
    {
        ['competition' => $competition, 'group' => $group, 'game' => $game] = $this->singlesGame();
        $this->checkIn($competition);

        GroupCheckInExceptionSetGuard::ensureCanRecordSet($game, $this->withException($group));

        $this->addToAssertionCount(1);
    }

    public function test_singles_game_with_an_absent_player_is_rejected(): void
    {
        ['competition' => $competition, 'group' => $group, 'game' => $game, 'players' => $players] = $this->singlesGame();
        $this->checkIn($competition, [$players[0]]);

        $this->assertRejected($game, $this->withException($group));
        $this->assertNull($this->member($competition, $players[1])->checked_in_at, 'El guard no acredita.');
    }

    public function test_doubles_game_requires_both_members_of_each_pair(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createDoublesCompetition();
        $players = $context->createPlayers(4);
        $entries = $context->registerPairs($competition, array_chunk($players, 2));
        $group = $context->createGroupWithEntries($competition, $entries);
        $context->generateRoundRobin($group)->assertCreated();
        $game = Game::query()->where('group_id', $group->id)->firstOrFail();
        $this->checkIn($competition, [$players[0], $players[1], $players[2]]);

        $this->assertRejected($game, $this->withException($group));

        $this->checkIn($competition, [$players[3]]);
        GroupCheckInExceptionSetGuard::ensureCanRecordSet($game->fresh('competition'), $this->withException($group));
    }

    public function test_doubles_pair_with_a_single_member_loaded_is_rejected(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createDoublesCompetition();
        $players = $context->createPlayers(4);
        $entries = $context->registerPairs($competition, array_chunk($players, 2));
        $group = $context->createGroupWithEntries($competition, $entries);
        $context->generateRoundRobin($group)->assertCreated();
        $game = Game::query()->where('group_id', $group->id)->firstOrFail();
        $this->checkIn($competition);
        $this->member($competition, $players[3])->delete();

        $this->assertRejected($game, $this->withException($group));
    }

    /**
     * @return array{competition: Competition, group: Group, game: Game, players: array<int, Player>}
     */
    private function singlesGame(): array
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(2);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players);
        $context->generateRoundRobin($group)->assertCreated();

        return [
            'competition' => $competition,
            'group' => $group,
            'game' => Game::query()->with('competition')->where('group_id', $group->id)->firstOrFail(),
            'players' => $players,
        ];
    }

    private function withException(Group $group): Group
    {
        $group->forceFill(['check_in_exception_at' => now()])->save();

        return $group->fresh();
    }

    /**
     * @param  array<int, Player>|null  $players  null = todos los integrantes de la competencia.
     */
    private function checkIn(Competition $competition, ?array $players = null): void
    {
        CompetitionEntryMember::query()
            ->where('competition_id', $competition->id)
            ->when($players !== null, fn ($query) => $query->whereIn(
                'player_id',
                array_map(static fn (Player $player): int => $player->id, $players),
            ))
            ->update(['checked_in_at' => now()]);
    }

    private function member(Competition $competition, Player $player): CompetitionEntryMember
    {
        return CompetitionEntryMember::query()
            ->where('competition_id', $competition->id)
            ->where('player_id', $player->id)
            ->firstOrFail();
    }

    private function assertRejected(Game $game, Group $group): void
    {
        try {
            GroupCheckInExceptionSetGuard::ensureCanRecordSet($game->fresh('competition'), $group);
            $this->fail('Se esperaba el rechazo de la regla 7.');
        } catch (ValidationException $exception) {
            $this->assertSame(
                ['game' => [GroupPlayingTableGuard::SET_BLOCKED_BY_CHECK_IN_EXCEPTION_MESSAGE]],
                $exception->errors(),
            );
        }
    }
}
