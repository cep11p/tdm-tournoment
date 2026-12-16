<?php

namespace App\Http\Resources\Competition;

use App\Data\Competition\CompetitionStandingData;
use App\Enums\GameStatus;
use App\Enums\GroupPlayerStatus;
use App\Models\CompetitionEntry;
use App\Models\Game;
use App\Models\GroupEntry;
use App\Support\Bracket\GroupBracketReadiness;
use App\Support\Competition\PublicCompetitionGroupView;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Collection;

class PublicCompetitionGroupResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        /** @var PublicCompetitionGroupView $view */
        $view = $this->resource;
        $group = $view->group;

        return [
            'id' => $group->id,
            'name' => $group->name,
            'participants' => $this->participants($group->groupEntries),
            'games' => $this->games($group->games),
            'standings' => $this->standings($view),
        ];
    }

    /**
     * @param  Collection<int, GroupEntry>  $entries
     * @return list<array{entry_id: int, display_name: string, status: array{code: string, label: string}}>
     */
    private function participants(Collection $entries): array
    {
        $participants = [];

        foreach ($entries as $entry) {
            $competitionEntry = $entry->competitionEntry;

            if ($competitionEntry === null) {
                continue;
            }

            $status = $entry->status instanceof GroupPlayerStatus
                ? $entry->status
                : GroupPlayerStatus::from((string) $entry->status);

            $participants[] = [
                'entry_id' => (int) $competitionEntry->id,
                'display_name' => $this->displayName($competitionEntry),
                'status' => $this->participantStatus($status),
            ];
        }

        return $participants;
    }

    /**
     * Nombre público: nombre y apellido de cada integrante, en member_order.
     * No usa display_name persistido ni apodo.
     */
    private function displayName(CompetitionEntry $entry): string
    {
        return $entry->members
            ->sortBy(fn ($member): array => [(int) $member->member_order, (int) $member->id])
            ->map(function ($member): string {
                $player = $member->player;

                if ($player === null) {
                    return '';
                }

                return trim($player->first_name.' '.$player->last_name);
            })
            ->filter(fn (string $name): bool => $name !== '')
            ->implode(' / ');
    }

    /**
     * @return array{code: string, label: string}
     */
    private function participantStatus(GroupPlayerStatus $status): array
    {
        return match ($status) {
            GroupPlayerStatus::Active => ['code' => 'active', 'label' => 'Activo'],
            GroupPlayerStatus::Withdrawn => ['code' => 'withdrawn', 'label' => 'Retirado'],
            GroupPlayerStatus::Disqualified => ['code' => 'disqualified', 'label' => 'Descalificado'],
        };
    }

    /**
     * @param  Collection<int, Game>  $games
     * @return list<array<string, mixed>>
     */
    private function games(Collection $games): array
    {
        $payload = [];

        foreach ($games as $game) {
            $status = $game->status instanceof GameStatus
                ? $game->status
                : GameStatus::from((string) $game->status);

            if (! in_array($status, [GameStatus::Pending, GameStatus::InProgress, GameStatus::Finished], true)) {
                continue;
            }

            $payload[] = [
                'id' => $game->id,
                'round' => $game->group_round !== null ? (int) $game->group_round : null,
                'match' => $game->group_match !== null ? (int) $game->group_match : null,
                'entry1_id' => (int) $game->entry1_id,
                'entry2_id' => $game->entry2_id !== null ? (int) $game->entry2_id : null,
                'status' => $this->gameStatus($status),
                'winner_entry_id' => $game->winner_entry_id !== null ? (int) $game->winner_entry_id : null,
                'best_of' => $game->best_of !== null ? (int) $game->best_of : null,
                'sets_to_win' => $game->sets_to_win !== null ? (int) $game->sets_to_win : null,
                'sets' => $this->sets($game),
            ];
        }

        return $payload;
    }

    /**
     * @return array{code: string, label: string}
     */
    private function gameStatus(GameStatus $status): array
    {
        return match ($status) {
            GameStatus::Pending => ['code' => 'pending', 'label' => 'Pendiente'],
            GameStatus::InProgress => ['code' => 'in_progress', 'label' => 'En juego'],
            GameStatus::Finished => ['code' => 'finished', 'label' => 'Finalizado'],
            GameStatus::NotNeeded => ['code' => 'not_needed', 'label' => 'No necesario'],
        };
    }

    /**
     * @return list<array{number: int, entry1_score: int, entry2_score: int}>
     */
    private function sets(Game $game): array
    {
        return $game->sets
            ->sortBy(fn ($set): array => [(int) $set->set_number, (int) $set->id])
            ->values()
            ->map(fn ($set): array => [
                'number' => (int) $set->set_number,
                'entry1_score' => (int) $set->player1_score,
                'entry2_score' => (int) $set->player2_score,
            ])
            ->all();
    }

    /**
     * @return array{
     *     provisional: bool,
     *     pending_tiebreak: bool,
     *     qualified_per_group: int,
     *     rows: list<array<string, mixed>>
     * }
     */
    private function standings(PublicCompetitionGroupView $view): array
    {
        $result = $view->standings;
        $rows = $result->standings->values();
        $eligible = $rows
            ->filter(fn (CompetitionStandingData $standing): bool => $standing->eligibleForQualification)
            ->values();
        $cutoff = min($view->qualifiedPerGroup, $eligible->count());
        $eligibleIndexByEntry = $eligible
            ->mapWithKeys(fn (CompetitionStandingData $standing, int $index): array => [
                (int) $standing->competitionEntryId => $index,
            ])
            ->all();
        $fixtureReady = $view->scheduleComplete && $view->group->groupEntries->count() >= 2;
        $stale = $result->staleManualTiebreaks !== [];
        $tieCrosses = $fixtureReady && ! $view->provisional && GroupBracketReadiness::manualTieCrossesQualifierCutoff(
            standings: $eligible,
            pendingManualTieEntryGroups: $result->pendingManualTieEntryGroups,
            qualifierCutoff: $cutoff,
        );

        $payload = [];

        foreach ($rows as $index => $standing) {
            $entryId = (int) $standing->competitionEntryId;

            $payload[] = [
                'entry_id' => $entryId,
                'position' => $index + 1,
                'played' => $standing->played(),
                'won' => $standing->won,
                'lost' => $standing->lost,
                'eligible_for_qualification' => $standing->eligibleForQualification,
                'qualification' => $this->qualification(
                    standing: $standing,
                    eligibleIndex: $eligibleIndexByEntry[$entryId] ?? -1,
                    cutoff: $cutoff,
                    fixtureReady: $fixtureReady,
                    provisional: $view->provisional,
                    stale: $stale,
                    tieCrosses: $tieCrosses,
                ),
            ];
        }

        return [
            'provisional' => $view->provisional,
            'pending_tiebreak' => $result->requiresManualTiebreak(),
            'qualified_per_group' => $view->qualifiedPerGroup,
            'rows' => $payload,
        ];
    }

    private function qualification(
        CompetitionStandingData $standing,
        int $eligibleIndex,
        int $cutoff,
        bool $fixtureReady,
        bool $provisional,
        bool $stale,
        bool $tieCrosses,
    ): string {
        if (! $standing->eligibleForQualification) {
            return 'ineligible';
        }

        if (! $fixtureReady) {
            return 'pending';
        }

        $inCutoff = $eligibleIndex >= 0 && $eligibleIndex < $cutoff;

        if ($provisional) {
            return $inCutoff ? 'qualifying_zone' : 'pending';
        }

        if ($tieCrosses && $standing->requiresManualTiebreak) {
            return 'pending_tiebreak';
        }

        if ($stale) {
            return 'pending';
        }

        return $inCutoff ? 'qualified' : 'not_qualified';
    }
}
