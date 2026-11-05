<?php

namespace App\Actions\Group;

use App\Actions\TeamTie\MaterializeTeamTieGamesAction;
use App\Enums\TeamTieStatus;
use App\Models\Group;
use App\Models\TeamTie;
use App\Models\TeamTieFormat;
use App\Support\Competition\TeamCompetitionSchedulingGuard;
use App\Support\Group\GroupActiveEntries;
use App\Support\Group\GroupRoundRobinSlotAllocator;
use App\Support\Group\RoundRobinScheduleBuilder;
use Illuminate\Support\Collection;

final class BuildGroupRoundRobinTeamTiesAction
{
    public function __construct(
        private readonly RoundRobinScheduleBuilder $scheduleBuilder,
        private readonly MaterializeTeamTieGamesAction $materializeTeamTieGames,
    ) {}

    /**
     * Crea los enfrentamientos faltantes entre equipos activos del grupo.
     * Los enfrentamientos existentes (con sus partidos, alineaciones y
     * resultados) no se modifican; los nuevos ocupan posiciones libres.
     *
     * @return Collection<int, TeamTie>
     */
    public function __invoke(Group $group): Collection
    {
        $group->loadMissing(['competition.teamTieFormat.slots']);

        TeamCompetitionSchedulingGuard::ensureFormatConfigured($group->competition);

        /** @var TeamTieFormat $format */
        $format = $group->competition->teamTieFormat;

        $existingTeamTies = $group->teamTies()->with('teamTieGames')->get();

        if ($existingTeamTies->isNotEmpty()) {
            TeamCompetitionSchedulingGuard::ensureExistingTeamTiesMatchFormat($existingTeamTies, $format);
        }

        $entryIds = GroupActiveEntries::ids($group);

        $competitionId = (int) $group->competition_id;
        $scheduleSlots = $this->scheduleSlots($entryIds);
        $existingPairs = GroupRoundRobinSlotAllocator::pairKeysFromGames($existingTeamTies);
        $occupiedSlots = GroupRoundRobinSlotAllocator::occupiedFromGames($existingTeamTies);
        $officialMaxRound = GroupRoundRobinSlotAllocator::officialMaxRound($scheduleSlots);
        $created = collect();

        foreach ($scheduleSlots as $slot) {
            $entry1Id = $slot['entry1_id'];
            $entry2Id = $slot['entry2_id'];
            $pairKey = GroupRoundRobinSlotAllocator::pairKey($entry1Id, $entry2Id);

            if (isset($existingPairs[$pairKey])) {
                continue;
            }

            $allocated = GroupRoundRobinSlotAllocator::allocate(
                $slot['group_round'],
                $slot['group_match'],
                $occupiedSlots,
                $officialMaxRound,
            );

            $teamTie = TeamTie::query()->create([
                'competition_id' => $competitionId,
                'group_id' => $group->id,
                'entry1_id' => $entry1Id,
                'entry2_id' => $entry2Id,
                'team_tie_format_id' => $format->id,
                'victories_required' => (int) $format->victories_required,
                'format_name' => $format->name,
                'group_round' => $allocated['group_round'],
                'group_match' => $allocated['group_match'],
                'status' => TeamTieStatus::Pending,
                'is_bye' => false,
                'winner_entry_id' => null,
            ]);

            ($this->materializeTeamTieGames)($teamTie, $format);

            $existingPairs[$pairKey] = true;
            $created->push($teamTie);
        }

        return $created;
    }

    /**
     * @param  list<int>  $entryIds
     * @return list<array{entry1_id: int, entry2_id: int, group_round: int, group_match: int}>
     */
    private function scheduleSlots(array $entryIds): array
    {
        $slots = [];

        foreach ($this->scheduleBuilder->build($entryIds) as $roundIndex => $roundPairings) {
            foreach ($roundPairings as $matchIndex => $pairing) {
                $slots[] = [
                    'entry1_id' => $pairing['entry1_id'],
                    'entry2_id' => $pairing['entry2_id'],
                    'group_round' => $roundIndex + 1,
                    'group_match' => $matchIndex + 1,
                ];
            }
        }

        return $slots;
    }
}
