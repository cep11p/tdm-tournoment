<?php

namespace Tests\Support;

use App\Enums\AuditAction;
use App\Enums\GameStatus;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\CompetitionEntryMember;
use App\Models\Game;
use App\Models\Group;
use App\Models\Player;
use App\Models\Tournament;
use Illuminate\Testing\TestResponse;
use Spatie\Activitylog\Models\Activity;

/**
 * Helpers de pruebas de asignación automática de mesas (TABLES-3) sobre
 * varias categorías de un mismo torneo. Requiere cabeceras de organizador.
 */
trait TableAllocationTestHelpers
{
    protected function competitionIn(TournamentTestContext $context, Tournament $tournament, bool $doubles = false): Competition
    {
        $competition = $doubles ? $context->createDoublesCompetition() : $context->createCompetition();
        $orphan = $competition->tournament_id;
        $competition->update(['tournament_id' => $tournament->id]);
        Tournament::query()->whereKey($orphan)->delete();

        return $competition->fresh('tournament');
    }

    /**
     * Grupo de singles con fixture generado por la API.
     *
     * @param  array<int, Player>  $players
     */
    protected function singlesGroupOf(TournamentTestContext $context, Competition $competition, array $players, string $name): Group
    {
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players, $name);
        $context->generateRoundRobin($group)->assertCreated();

        return $group;
    }

    /**
     * Grupo de dobles con fixture generado por la API.
     *
     * @param  array<int, array{Player, Player}>  $pairs
     */
    protected function doublesGroupOf(TournamentTestContext $context, Competition $competition, array $pairs, string $name): Group
    {
        $entries = $context->registerPairs($competition, $pairs);
        $group = $context->createGroupWithEntries($competition, $entries, $name);
        $context->generateRoundRobin($group)->assertCreated();

        return $group;
    }

    protected function checkInEveryone(TournamentTestContext $context, Competition $competition): void
    {
        $this->postJson($context->apiUrl("competitions/{$competition->id}/check-in/bulk"), [
            'action' => 'mark_all_present',
        ])->assertOk();
    }

    protected function checkInMember(TournamentTestContext $context, Competition $competition, Player $player): TestResponse
    {
        $member = CompetitionEntryMember::query()
            ->where('competition_id', $competition->id)
            ->where('player_id', $player->id)
            ->firstOrFail();

        return $this->postJson($context->apiUrl("competitions/{$competition->id}/check-in/members/{$member->id}"));
    }

    /**
     * Cierra con resultado los partidos abiertos del grupo. Con $player, solo
     * los partidos en los que juega.
     */
    protected function finishGroupGames(TournamentTestContext $context, Group $group, ?Player $player = null): void
    {
        $query = Game::query()
            ->where('group_id', $group->id)
            ->whereIn('status', [GameStatus::Pending, GameStatus::InProgress])
            ->orderBy('id');

        if ($player !== null) {
            $entryIds = CompetitionEntry::query()
                ->where('competition_id', $group->competition_id)
                ->whereHas('members', fn ($members) => $members->where('player_id', $player->id))
                ->pluck('id');

            $query->where(fn ($games) => $games->whereIn('entry1_id', $entryIds)->orWhereIn('entry2_id', $entryIds));
        }

        foreach ($query->get() as $game) {
            $context->finishGameByEntryViaApi($game, (int) $game->entry1_id)->assertSuccessful();
        }
    }

    protected function latestActivity(AuditAction $action): Activity
    {
        return Activity::query()
            ->where('description', $action->value)
            ->latest('id')
            ->firstOrFail();
    }
}
