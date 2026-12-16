<?php

namespace App\Actions\Tournament;

use App\Enums\CompetitionType;
use App\Models\Competition;
use Illuminate\Database\Eloquent\Collection;

final class ListPublicTournamentCompetitionsAction
{
    public function __construct(private readonly ShowPublicTournamentAction $show) {}

    /**
     * @return Collection<int, Competition>
     */
    public function __invoke(string $publicId): Collection
    {
        $tournament = ($this->show)($publicId);

        $competitions = $tournament->competitions()
            ->whereIn('type', [CompetitionType::Singles->value, CompetitionType::Doubles->value])
            ->withCount([
                'entries as participants_count',
                'games',
            ])
            ->orderBy('id')
            ->get();

        $competitions->each(fn (Competition $competition) => $competition->setRelation('tournament', $tournament));

        return $competitions;
    }
}
