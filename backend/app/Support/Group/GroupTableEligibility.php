<?php

namespace App\Support\Group;

use App\Enums\CompetitionType;
use App\Enums\GameStatus;
use App\Enums\GroupTableIneligibilityReason;
use App\Enums\TournamentStatus;
use App\Models\CompetitionEntry;
use App\Models\CompetitionEntryMember;
use App\Models\Game;
use App\Models\Group;
use App\Models\GroupEntry;
use App\Support\Competition\CompetitionEntryDisplayName;

/**
 * Elegibilidad de un grupo para recibir mesa (TABLES-3, reglas 1 a 5).
 * Solo lectura: no bloquea filas ni escribe. El reconciliador la invoca
 * con los locks ya tomados.
 *
 * La habilitación excepcional se lee de `groups.check_in_exception_at`, salvo
 * que se indique explícitamente.
 */
final class GroupTableEligibility
{
    public static function evaluate(Group $group, ?bool $checkInException = null): GroupTableEligibilityResult
    {
        $checkInException ??= $group->hasCheckInException();

        $group->loadMissing([
            'competition.tournament',
            'groupEntries.competitionEntry.members.player',
            'games',
        ]);

        $competition = $group->competition;
        $supported = self::isSupported($group);
        $allocationOpen = $competition->tournament?->status !== TournamentStatus::Finished
            && ! $competition->brackets()->exists();

        $activeEntries = $group->groupEntries
            ->filter(static fn (GroupEntry $groupEntry): bool => $groupEntry->isActive())
            ->sortBy('competition_entry_id')
            ->values();

        $activeEntryIds = $activeEntries
            ->map(static fn (GroupEntry $groupEntry): int => (int) $groupEntry->competition_entry_id)
            ->all();

        $expectedMembers = $competition->expectedMemberCount();
        $checkedInByEntry = [];
        $missingCheckIns = [];

        foreach ($activeEntries as $groupEntry) {
            $entry = $groupEntry->competitionEntry;
            $missing = self::missingCheckIn($entry, $expectedMembers);
            $checkedInByEntry[(int) $entry->id] = $missing === null;

            if ($missing !== null) {
                $missingCheckIns[] = $missing;
            }
        }

        $openGames = $group->games
            ->filter(static fn (Game $game): bool => self::isOpen($game))
            ->sortBy('id')
            ->values();

        $openGameIds = $openGames->map(static fn (Game $game): int => (int) $game->id)->all();

        $disputableGameIds = $openGames
            ->filter(static fn (Game $game): bool => self::isDisputable($game, $checkedInByEntry))
            ->map(static fn (Game $game): int => (int) $game->id)
            ->values()
            ->all();

        $openGamePlayerIds = self::openGamePlayerIds($group, $openGames);

        $finished = $group->games->isNotEmpty() && $openGameIds === [];

        $reasons = $finished
            ? []
            : self::reasons($group, count($activeEntryIds), $missingCheckIns, $disputableGameIds, $checkInException);

        $eligible = $supported
            && $allocationOpen
            && ! $finished
            && $openGameIds !== []
            && $reasons === [];

        return new GroupTableEligibilityResult(
            groupId: (int) $group->id,
            supported: $supported,
            allocationOpen: $allocationOpen,
            checkInException: $checkInException,
            finished: $finished,
            eligible: $eligible,
            reasons: $reasons,
            openGameIds: $openGameIds,
            disputableGameIds: $disputableGameIds,
            missingCheckIns: $missingCheckIns,
            openGamePlayerIds: $openGamePlayerIds,
        );
    }

    /**
     * Jugadores que todavía tienen partidos abiertos en el grupo (ambos lados;
     * en dobles, los dos integrantes). Los árbitros no cuentan.
     *
     * @param  iterable<int, Game>  $openGames
     * @return list<int>
     */
    private static function openGamePlayerIds(Group $group, iterable $openGames): array
    {
        $playerIdsByEntry = [];

        foreach ($group->groupEntries as $groupEntry) {
            $entry = $groupEntry->competitionEntry;

            if ($entry === null) {
                continue;
            }

            $playerIdsByEntry[(int) $entry->id] = $entry->members
                ->map(static fn (CompetitionEntryMember $member): int => (int) $member->player_id)
                ->all();
        }

        $playerIds = [];

        foreach ($openGames as $game) {
            foreach ([$game->entry1_id, $game->entry2_id] as $entryId) {
                foreach ($entryId !== null ? ($playerIdsByEntry[(int) $entryId] ?? []) : [] as $playerId) {
                    $playerIds[$playerId] = true;
                }
            }
        }

        $playerIds = array_keys($playerIds);
        sort($playerIds);

        return $playerIds;
    }

    /**
     * Singles o dobles con fase de grupos (equipos queda para TABLES-4).
     */
    public static function isSupported(Group $group): bool
    {
        $group->loadMissing('competition');
        $competition = $group->competition;

        if ($competition === null) {
            return false;
        }

        return in_array($competition->type, [CompetitionType::Singles, CompetitionType::Doubles], true)
            && $competition->format->hasGroupStage();
    }

    /**
     * @param  list<array{competition_entry_id: int, display_name: string, player_ids: list<int>}>  $missingCheckIns
     * @param  list<int>  $disputableGameIds
     * @return list<GroupTableIneligibilityReason>
     */
    private static function reasons(
        Group $group,
        int $activeCount,
        array $missingCheckIns,
        array $disputableGameIds,
        bool $checkInException,
    ): array {
        $reasons = [];

        if ($group->games->isEmpty()) {
            $reasons[] = GroupTableIneligibilityReason::FixtureMissing;
        } elseif ($activeCount >= 2 && ! GroupScheduleCompletion::hasCompleteGamesSchedule($group)) {
            $reasons[] = GroupTableIneligibilityReason::FixtureIncomplete;
        }

        if ($activeCount < 2) {
            $reasons[] = GroupTableIneligibilityReason::NotEnoughActive;
        }

        if ($missingCheckIns === []) {
            return $reasons;
        }

        if (! $checkInException) {
            $reasons[] = GroupTableIneligibilityReason::PendingCheckIn;
        } elseif ($disputableGameIds === []) {
            $reasons[] = GroupTableIneligibilityReason::NoDisputableGames;
        }

        return $reasons;
    }

    /**
     * Pendiente o en juego, y no BYE. Un partido en juego sin mesa sigue abierto.
     */
    private static function isOpen(Game $game): bool
    {
        return in_array($game->status, [GameStatus::Pending, GameStatus::InProgress], true)
            && ! $game->is_bye;
    }

    /**
     * Abierto, con los dos participantes activos en el grupo y todos sus
     * integrantes acreditados.
     *
     * @param  array<int, bool>  $checkedInByEntry  Solo inscripciones activas del grupo.
     */
    private static function isDisputable(Game $game, array $checkedInByEntry): bool
    {
        if ($game->entry1_id === null || $game->entry2_id === null) {
            return false;
        }

        return ($checkedInByEntry[(int) $game->entry1_id] ?? false)
            && ($checkedInByEntry[(int) $game->entry2_id] ?? false);
    }

    /**
     * Null si la inscripción tiene todos sus integrantes acreditados. En dobles,
     * una pareja con un solo integrante cargado tampoco está completa.
     *
     * @return array{competition_entry_id: int, display_name: string, player_ids: list<int>}|null
     */
    private static function missingCheckIn(CompetitionEntry $entry, int $expectedMembers): ?array
    {
        $pending = $entry->members
            ->reject(static fn (CompetitionEntryMember $member): bool => $member->isCheckedIn())
            ->sortBy('member_order')
            ->values();

        if ($pending->isEmpty() && $entry->members->count() >= $expectedMembers) {
            return null;
        }

        return [
            'competition_entry_id' => (int) $entry->id,
            'display_name' => CompetitionEntryDisplayName::for($entry),
            'player_ids' => $pending
                ->map(static fn (CompetitionEntryMember $member): int => (int) $member->player_id)
                ->all(),
        ];
    }
}
