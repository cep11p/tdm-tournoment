<?php

namespace App\Actions\Tournament;

use App\Enums\CompetitionType;
use App\Models\Competition;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

final class ShowPublicTournamentCompetitionAction
{
    public const UNAVAILABLE = 'Esta competencia no está disponible para consulta pública.';

    public function __construct(private readonly ShowPublicTournamentAction $show) {}

    public function __invoke(string $publicId, string $competitionId): Competition
    {
        $tournament = ($this->show)($publicId);
        $key = $this->competitionKey($competitionId);

        if ($key === null) {
            throw new NotFoundHttpException(self::UNAVAILABLE);
        }

        $competition = $tournament->competitions()
            ->whereKey($key)
            ->whereIn('type', [CompetitionType::Singles->value, CompetitionType::Doubles->value])
            ->with('categoryModel:id,name')
            ->withCount([
                'entries as participants_count',
                'games',
            ])
            ->first();

        if ($competition === null) {
            throw new NotFoundHttpException(self::UNAVAILABLE);
        }

        $competition->setRelation('tournament', $tournament);

        return $competition;
    }

    private function competitionKey(string $competitionId): ?int
    {
        if (! preg_match('/^[1-9][0-9]*$/', $competitionId)) {
            return null;
        }

        if ((string) (int) $competitionId !== $competitionId) {
            return null;
        }

        return (int) $competitionId;
    }
}
