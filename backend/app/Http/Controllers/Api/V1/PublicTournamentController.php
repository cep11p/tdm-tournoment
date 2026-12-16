<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Tournament\ShowPublicTournamentAction;
use App\Http\Controllers\Controller;
use App\Http\Resources\Tournament\PublicTournamentResource;
use Illuminate\Http\JsonResponse;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

class PublicTournamentController extends Controller
{
    public function show(string $publicId, ShowPublicTournamentAction $show): JsonResponse
    {
        try {
            $resource = new PublicTournamentResource($show($publicId));
        } catch (NotFoundHttpException $exception) {
            return response()->json([
                'message' => $exception->getMessage(),
            ], 404)->header('Cache-Control', 'no-store, private');
        }

        return $resource->response()->header('Cache-Control', 'no-store, private');
    }
}
