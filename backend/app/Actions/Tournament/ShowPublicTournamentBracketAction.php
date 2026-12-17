<?php

namespace App\Actions\Tournament;

use App\Support\Bracket\PublicBracketProjector;
use Illuminate\Database\Eloquent\Relations\Relation;

final class ShowPublicTournamentBracketAction
{
    public function __construct(
        private readonly ShowPublicTournamentCompetitionAction $show,
        private readonly PublicBracketProjector $projector,
    ) {}

    /**
     * @return array<string, mixed>
     */
    public function __invoke(string $publicId, string $competitionId): array
    {
        $competition = ($this->show)($publicId, $competitionId);

        $bracket = $competition->brackets()
            ->with([
                'entryOrigins',
                'games.sets',
                'games.entry1.members' => $this->members(),
                'games.entry2.members' => $this->members(),
                'games.winnerEntry.members' => $this->members(),
            ])
            ->first();

        if ($bracket === null) {
            return [
                'available' => false,
                'bracket' => null,
                'participants' => [],
                'rounds' => [],
                'third_place' => null,
            ];
        }

        return $this->projector->project($competition, $bracket);
    }

    /**
     * @return \Closure(Relation): void
     */
    private function members(): \Closure
    {
        return function ($query): void {
            $query
                ->orderBy('member_order')
                ->orderBy('id')
                ->with('player:id,first_name,last_name');
        };
    }
}
