<?php

namespace App\Actions\Tournament;

use App\Models\Tournament;
use Illuminate\Support\Str;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

final class ShowPublicTournamentAction
{
    public const UNAVAILABLE = 'Este torneo no está disponible para consulta pública.';

    public function __invoke(string $publicId): Tournament
    {
        if (! Str::isUuid($publicId)) {
            throw new NotFoundHttpException(self::UNAVAILABLE);
        }

        $tournament = Tournament::query()
            ->where('public_id', $publicId)
            ->whereNotNull('published_at')
            ->first();

        if ($tournament === null) {
            throw new NotFoundHttpException(self::UNAVAILABLE);
        }

        return $tournament;
    }
}
