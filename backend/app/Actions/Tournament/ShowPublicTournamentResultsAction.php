<?php

namespace App\Actions\Tournament;

use App\Enums\PublicCompetitionStatus;
use App\Support\Competition\InconsistentPublicResults;
use App\Support\Competition\PublicCompetitionPresentation;
use App\Support\Competition\PublicCompetitionResultsProjector;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpKernel\Exception\HttpException;

final class ShowPublicTournamentResultsAction
{
    public const INCONSISTENT = 'No se pudieron consultar los resultados de esta competencia.';

    public function __construct(
        private readonly ShowPublicTournamentCompetitionAction $show,
        private readonly PublicCompetitionResultsProjector $projector,
    ) {}

    /**
     * @return array<string, mixed>
     */
    public function __invoke(string $publicId, string $competitionId): array
    {
        $competition = ($this->show)($publicId, $competitionId);

        if (PublicCompetitionPresentation::present($competition)['status'] !== PublicCompetitionStatus::Completed) {
            return $this->unavailable();
        }

        $standings = $competition->finalStandings()
            ->with([
                'entry.members' => function ($query): void {
                    $query
                        ->orderBy('member_order')
                        ->orderBy('id')
                        ->with('player:id,first_name,last_name');
                },
            ])
            ->get();

        try {
            return $this->projector->project($competition, $standings);
        } catch (InconsistentPublicResults $exception) {
            Log::error('Resultados públicos inconsistentes.', [
                'competition_id' => $competition->id,
                'reason' => $exception->getMessage(),
            ]);

            throw new HttpException(500, self::INCONSISTENT);
        }
    }

    /**
     * @return array<string, mixed>
     */
    private function unavailable(): array
    {
        return [
            'available' => false,
            'third_place_mode' => null,
            'participants' => [],
            'podium' => null,
            'standings' => [],
        ];
    }
}
