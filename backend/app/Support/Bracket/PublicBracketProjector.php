<?php

namespace App\Support\Bracket;

use App\Enums\BracketGamePurpose;
use App\Enums\GameStatus;
use App\Enums\ThirdPlaceMode;
use App\Models\Bracket;
use App\Models\BracketEntryOrigin;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\Game;
use Illuminate\Support\Collection;

/**
 * Traduce la proyección de BracketPrintStructureBuilder al contrato público.
 * No lee textos de placeholder ni display_name del snapshot de impresión.
 */
final class PublicBracketProjector
{
    public function __construct(
        private readonly BracketPrintStructureBuilder $builder,
    ) {}

    /**
     * @return array<string, mixed>
     */
    public function project(Competition $competition, Bracket $bracket): array
    {
        $origins = $bracket->entryOrigins->keyBy(
            fn (BracketEntryOrigin $origin): int => (int) $origin->competition_entry_id,
        );

        $printed = $this->builder->build(
            $bracket,
            $competition,
            PrintBracketMatchSnapshot::fromGames($bracket->games, $origins),
            [
                'id' => (int) $competition->tournament_id,
                'name' => '',
            ],
        )->toArray();

        $games = $this->indexGames($bracket);
        $entries = $this->indexEntries($bracket);
        $rounds = [];

        foreach ($printed['rounds'] as $round) {
            $rounds[] = $this->round($round, $games);
        }

        $thirdPlace = $this->thirdPlace($competition, $bracket, $printed['third_place'], $games);

        return [
            'available' => true,
            'bracket' => [
                'size' => (int) $printed['bracket']['bracket_size'],
                'byes_count' => (int) $printed['bracket']['byes_count'],
                'rounds_count' => (int) $printed['bracket']['rounds_count'],
            ],
            'participants' => $this->participants($rounds, $thirdPlace['match'], $entries, $origins),
            'rounds' => $rounds,
            'third_place' => $thirdPlace,
        ];
    }

    /**
     * @return array<string, Game>
     */
    private function indexGames(Bracket $bracket): array
    {
        $indexed = [];

        foreach ($bracket->games as $game) {
            $purpose = $game->bracket_purpose instanceof BracketGamePurpose
                ? $game->bracket_purpose
                : BracketGamePurpose::from((string) $game->bracket_purpose);

            if ($purpose === BracketGamePurpose::ThirdPlace) {
                $indexed['third_place'] = $game;

                continue;
            }

            if ($game->bracket_round === null || $game->bracket_match === null) {
                continue;
            }

            $indexed[sprintf('main:%d:%d', (int) $game->bracket_round, (int) $game->bracket_match)] = $game;
        }

        return $indexed;
    }

    /**
     * @return array<int, CompetitionEntry>
     */
    private function indexEntries(Bracket $bracket): array
    {
        $indexed = [];

        foreach ($bracket->games as $game) {
            foreach ([$game->entry1, $game->entry2, $game->winnerEntry] as $entry) {
                if ($entry instanceof CompetitionEntry) {
                    $indexed[(int) $entry->id] = $entry;
                }
            }
        }

        return $indexed;
    }

    /**
     * @param  array<string, mixed>  $round
     * @param  array<string, Game>  $games
     * @return array<string, mixed>
     */
    private function round(array $round, array $games): array
    {
        $number = (int) $round['number'];
        $matches = [];
        $persistedLabel = null;
        $hasPersisted = false;

        foreach ($round['matches'] as $match) {
            $matchNumber = (int) $match['match_number'];
            $slot = sprintf('main:%d:%d', $number, $matchNumber);
            $game = $games[$slot] ?? null;
            $matches[] = $this->match(
                printMatch: $match,
                slot: $slot,
                purpose: BracketGamePurpose::Main->value,
                sourceRoundNumber: $number,
                game: $game,
                sourceRole: 'winner',
            );

            if ($game instanceof Game) {
                $hasPersisted = true;

                if (is_string($game->round) && $game->round !== '') {
                    $persistedLabel ??= (string) $game->round;
                }
            }
        }

        return [
            'number' => $number,
            'label' => $persistedLabel ?? (string) $round['label'],
            'label_source' => $hasPersisted ? 'persisted' : 'derived',
            'matches' => $matches,
        ];
    }

    /**
     * @param  array<string, mixed>|null  $printed
     * @param  array<string, Game>  $games
     * @return array{mode: string, match: array<string, mixed>|null}
     */
    private function thirdPlace(Competition $competition, Bracket $bracket, ?array $printed, array $games): array
    {
        $mode = $competition->third_place_mode instanceof ThirdPlaceMode
            ? $competition->third_place_mode
            : ThirdPlaceMode::from((string) $competition->third_place_mode);

        $match = null;

        if (
            $mode === ThirdPlaceMode::Playoff
            && is_array($printed)
            && array_key_exists('exists_in_database', $printed)
        ) {
            $semifinalRound = BracketPodiumSupport::semifinalRound($bracket);
            $game = $games['third_place'] ?? null;
            $match = $this->match(
                printMatch: [
                    'match_number' => $game?->bracket_match !== null ? (int) $game->bracket_match : 1,
                    'exists_in_database' => (bool) $printed['exists_in_database'],
                    'side1' => $printed['side1'] ?? null,
                    'side2' => $printed['side2'] ?? null,
                    'source_match_1' => 1,
                    'source_match_2' => 2,
                ],
                slot: 'third_place',
                purpose: BracketGamePurpose::ThirdPlace->value,
                sourceRoundNumber: $semifinalRound === null ? 1 : $semifinalRound + 1,
                game: $game,
                sourceRole: 'loser',
            );
        }

        return [
            'mode' => $mode->value,
            'match' => $match,
        ];
    }

    /**
     * @param  array<string, mixed>  $printMatch
     * @return array<string, mixed>
     */
    private function match(
        array $printMatch,
        string $slot,
        string $purpose,
        int $sourceRoundNumber,
        ?Game $game,
        string $sourceRole,
    ): array {
        $persisted = (bool) ($printMatch['exists_in_database'] ?? false) && $game instanceof Game;
        $sourceSlots = $this->sourceSlots($printMatch, $sourceRoundNumber);
        $isBye = $persisted && (bool) $game->is_bye;

        return [
            'slot' => $slot,
            'persistence' => $persisted ? 'persisted' : 'projected',
            'game_id' => $persisted ? (int) $game->id : null,
            'purpose' => $purpose,
            'match_number' => (int) $printMatch['match_number'],
            'is_bye' => $isBye,
            'status' => $persisted ? $this->status($game) : null,
            'source_slots' => $sourceSlots,
            'winner_entry_id' => $persisted && $game->winner_entry_id !== null
                ? (int) $game->winner_entry_id
                : null,
            'rules' => $persisted ? $this->rules($game, $isBye) : null,
            'sets' => $persisted ? $this->sets($game, $isBye) : [],
            'sides' => [
                'entry1' => $this->side(
                    is_array($printMatch['side1'] ?? null) ? $printMatch['side1'] : null,
                    $persisted,
                    false,
                    $sourceSlots[0] ?? null,
                    $sourceSlots === [] ? null : $sourceRole,
                ),
                'entry2' => $this->side(
                    is_array($printMatch['side2'] ?? null) ? $printMatch['side2'] : null,
                    $persisted,
                    $isBye,
                    $sourceSlots[1] ?? null,
                    $sourceSlots === [] ? null : $sourceRole,
                ),
            ],
        ];
    }

    /**
     * @param  array<string, mixed>  $printMatch
     * @return list<string>
     */
    private function sourceSlots(array $printMatch, int $roundNumber): array
    {
        if ($roundNumber <= 1) {
            return [];
        }

        $first = $printMatch['source_match_1'] ?? null;
        $second = $printMatch['source_match_2'] ?? null;

        if ($first === null || $second === null) {
            return [];
        }

        $previous = $roundNumber - 1;

        return [
            sprintf('main:%d:%d', $previous, (int) $first),
            sprintf('main:%d:%d', $previous, (int) $second),
        ];
    }

    /**
     * @param  array<string, mixed>|null  $side
     * @return array{kind: string, entry_id: int|null, source_slot: string|null, source_role: string|null}
     */
    private function side(
        ?array $side,
        bool $persisted,
        bool $byeSide,
        ?string $sourceSlot,
        ?string $sourceRole,
    ): array {
        $entryId = isset($side['competition_entry_id']) ? (int) $side['competition_entry_id'] : null;

        if ($byeSide && $entryId === null) {
            $kind = 'bye';
        } elseif ($entryId === null) {
            $kind = 'unknown';
        } elseif ($persisted) {
            $kind = 'confirmed';
        } else {
            $kind = 'projected';
        }

        return [
            'kind' => $kind,
            'entry_id' => $kind === 'bye' || $kind === 'unknown' ? null : $entryId,
            'source_slot' => $sourceSlot,
            'source_role' => $sourceRole,
        ];
    }

    /**
     * @return array{code: string, label: string}
     */
    private function status(Game $game): array
    {
        $status = $game->status instanceof GameStatus
            ? $game->status
            : GameStatus::from((string) $game->status);

        return match ($status) {
            GameStatus::Pending => ['code' => 'pending', 'label' => 'Pendiente'],
            GameStatus::InProgress => ['code' => 'in_progress', 'label' => 'En juego'],
            GameStatus::Finished => ['code' => 'finished', 'label' => 'Finalizado'],
            GameStatus::NotNeeded => ['code' => 'not_needed', 'label' => 'No necesario'],
        };
    }

    /**
     * @return array{source: string, best_of: int, sets_to_win: int}|null
     */
    private function rules(Game $game, bool $isBye): ?array
    {
        if ($isBye || $game->best_of === null || $game->sets_to_win === null) {
            return null;
        }

        return [
            'source' => 'effective',
            'best_of' => (int) $game->best_of,
            'sets_to_win' => (int) $game->sets_to_win,
        ];
    }

    /**
     * @return list<array{number: int, entry1_score: int, entry2_score: int}>
     */
    private function sets(Game $game, bool $isBye): array
    {
        if ($isBye) {
            return [];
        }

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
     * @param  list<array<string, mixed>>  $rounds
     * @param  array<string, mixed>|null  $thirdPlaceMatch
     * @param  array<int, CompetitionEntry>  $entries
     * @param  Collection<int, BracketEntryOrigin>  $origins
     * @return list<array{entry_id: int, display_name: string, origin: array{group_name: string, position: int}|null}>
     */
    private function participants(array $rounds, ?array $thirdPlaceMatch, array $entries, Collection $origins): array
    {
        $ids = [];

        $collect = function (array $match) use (&$ids): void {
            foreach (['entry1', 'entry2'] as $side) {
                $entryId = $match['sides'][$side]['entry_id'] ?? null;

                if (is_int($entryId)) {
                    $ids[$entryId] = $entryId;
                }
            }
        };

        foreach ($rounds as $round) {
            foreach ($round['matches'] as $match) {
                $collect($match);
            }
        }

        if ($thirdPlaceMatch !== null) {
            $collect($thirdPlaceMatch);
        }

        $ids = array_values($ids);
        sort($ids);
        $participants = [];

        foreach ($ids as $entryId) {
            $entry = $entries[$entryId] ?? null;
            $origin = $origins->get($entryId);

            $participants[] = [
                'entry_id' => $entryId,
                'display_name' => $entry instanceof CompetitionEntry ? $this->displayName($entry) : '',
                'origin' => $origin instanceof BracketEntryOrigin
                    ? [
                        'group_name' => (string) $origin->group_name,
                        'position' => (int) $origin->group_position,
                    ]
                    : null,
            ];
        }

        return $participants;
    }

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
}
