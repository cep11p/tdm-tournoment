<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Tournament\ListPublicTournamentCompetitionGroupsAction;
use App\Actions\Tournament\ListPublicTournamentCompetitionsAction;
use App\Actions\Tournament\ShowPublicTournamentAction;
use App\Actions\Tournament\ShowPublicTournamentBracketAction;
use App\Actions\Tournament\ShowPublicTournamentCompetitionAction;
use App\Actions\Tournament\ShowPublicTournamentResultsAction;
use App\Http\Controllers\Controller;
use App\Http\Resources\Competition\PublicBracketResource;
use App\Http\Resources\Competition\PublicCompetitionDetailResource;
use App\Http\Resources\Competition\PublicCompetitionGroupResource;
use App\Http\Resources\Competition\PublicCompetitionResultsResource;
use App\Http\Resources\Competition\PublicCompetitionSummaryResource;
use App\Http\Resources\Tournament\PublicTournamentResource;
use Illuminate\Http\JsonResponse;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

class PublicTournamentController extends Controller
{
    public function show(string $publicId, ShowPublicTournamentAction $show): JsonResponse
    {
        try {
            $resource = new PublicTournamentResource($show($publicId));
        } catch (NotFoundHttpException $exception) {
            return $this->unavailable($exception);
        }

        return $resource->response()->header('Cache-Control', 'no-store, private');
    }

    public function competitions(string $publicId, ListPublicTournamentCompetitionsAction $list): JsonResponse
    {
        try {
            $competitions = $list($publicId);
        } catch (NotFoundHttpException $exception) {
            return $this->unavailable($exception);
        }

        return PublicCompetitionSummaryResource::collection($competitions)
            ->response()
            ->header('Cache-Control', 'no-store, private');
    }

    public function competition(
        string $publicId,
        string $competitionId,
        ShowPublicTournamentCompetitionAction $show,
    ): JsonResponse {
        try {
            $competition = $show($publicId, $competitionId);
        } catch (NotFoundHttpException $exception) {
            return $this->unavailable($exception);
        }

        return (new PublicCompetitionDetailResource($competition))
            ->response()
            ->header('Cache-Control', 'no-store, private');
    }

    public function groups(
        string $publicId,
        string $competitionId,
        ListPublicTournamentCompetitionGroupsAction $list,
    ): JsonResponse {
        try {
            $groups = $list($publicId, $competitionId);
        } catch (NotFoundHttpException $exception) {
            return $this->unavailable($exception);
        }

        return PublicCompetitionGroupResource::collection($groups)
            ->response()
            ->header('Cache-Control', 'no-store, private');
    }

    public function bracket(
        string $publicId,
        string $competitionId,
        ShowPublicTournamentBracketAction $show,
    ): JsonResponse {
        try {
            $payload = $show($publicId, $competitionId);
        } catch (NotFoundHttpException $exception) {
            return $this->unavailable($exception);
        }

        return (new PublicBracketResource($payload))
            ->response()
            ->header('Cache-Control', 'no-store, private');
    }

    public function results(
        string $publicId,
        string $competitionId,
        ShowPublicTournamentResultsAction $show,
    ): JsonResponse {
        try {
            $payload = $show($publicId, $competitionId);
        } catch (NotFoundHttpException $exception) {
            return $this->unavailable($exception);
        } catch (HttpException $exception) {
            if ($exception->getStatusCode() !== 500) {
                throw $exception;
            }

            return response()->json([
                'message' => ShowPublicTournamentResultsAction::INCONSISTENT,
            ], 500)->header('Cache-Control', 'no-store, private');
        }

        return (new PublicCompetitionResultsResource($payload))
            ->response()
            ->header('Cache-Control', 'no-store, private');
    }

    private function unavailable(NotFoundHttpException $exception): JsonResponse
    {
        return response()->json([
            'message' => $exception->getMessage(),
        ], 404)->header('Cache-Control', 'no-store, private');
    }
}
