<?php

namespace App\Actions\Tournament;

use App\Enums\CompetitionFormat;
use App\Models\Competition;
use App\Support\Competition\PublicCompetitionGroupView;
use App\Support\Group\GroupActiveEntries;
use App\Support\Group\GroupFixtureOrder;
use App\Support\Group\GroupScheduleCompletion;
use App\Support\Group\GroupStandingsResolver;

final class ListPublicTournamentCompetitionGroupsAction
{
    public function __construct(
        private readonly ShowPublicTournamentCompetitionAction $show,
        private readonly GroupStandingsResolver $standings,
    ) {}

    /**
     * @return list<PublicCompetitionGroupView>
     */
    public function __invoke(string $publicId, string $competitionId): array
    {
        $competition = ($this->show)($publicId, $competitionId);

        if (! $this->format($competition)->hasGroupStage()) {
            return [];
        }

        $qualifiedPerGroup = (int) $competition->qualified_per_group;
        $groups = $competition->groups()
            ->orderBy('id')
            ->with([
                'groupEntries' => fn ($query) => $query
                    ->orderBy('sheet_position')
                    ->orderBy('id')
                    ->with([
                        'competitionEntry.members' => fn ($members) => $members
                            ->orderBy('member_order')
                            ->orderBy('id')
                            ->with('player:id,first_name,last_name'),
                    ]),
                'games' => function ($query): void {
                    $query->notRubber();
                    GroupFixtureOrder::apply($query->getQuery());
                },
                'games.sets',
            ])
            ->get();

        $views = [];

        foreach ($groups as $group) {
            $result = $this->standings->calculate($group);
            $scheduleComplete = GroupScheduleCompletion::hasCompleteGamesSchedule($group);
            $requiresSchedule = GroupActiveEntries::requiresSchedule($group);

            $views[] = new PublicCompetitionGroupView(
                group: $group,
                standings: $result,
                qualifiedPerGroup: $qualifiedPerGroup,
                scheduleComplete: $scheduleComplete,
                provisional: $result->isProvisional && ($requiresSchedule || ! $scheduleComplete),
            );
        }

        return $views;
    }

    private function format(Competition $competition): CompetitionFormat
    {
        return $competition->format instanceof CompetitionFormat
            ? $competition->format
            : CompetitionFormat::from((string) $competition->format);
    }
}
