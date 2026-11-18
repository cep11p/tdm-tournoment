<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\PlayingTable\PauseTableAllocationAction;
use App\Actions\PlayingTable\RecalculateTableAllocationAction;
use App\Actions\PlayingTable\ReportPlayingTableFailureAction;
use App\Actions\PlayingTable\ResumeTableAllocationAction;
use App\Http\Controllers\Controller;
use App\Http\Requests\PlayingTable\ReportPlayingTableFailureRequest;
use App\Models\PlayingTable;
use App\Models\Tournament;
use App\Support\PlayingTable\BuildTableAllocationPayload;
use Illuminate\Http\JsonResponse;

/**
 * Administración de la asignación de mesas de un torneo (TABLES-3). Todas
 * las operaciones responden con la vista general, ya reconciliada.
 */
class TableAllocationController extends Controller
{
    public function show(Tournament $tournament): JsonResponse
    {
        return $this->overview($tournament);
    }

    public function failure(
        ReportPlayingTableFailureRequest $request,
        Tournament $tournament,
        PlayingTable $playingTable,
        ReportPlayingTableFailureAction $reportFailure,
    ): JsonResponse {
        $reportFailure($tournament, $playingTable, $request->targetPlayingTableId(), $request->reason());

        return $this->overview($tournament);
    }

    public function pause(Tournament $tournament, PauseTableAllocationAction $pause): JsonResponse
    {
        $pause($tournament);

        return $this->overview($tournament);
    }

    public function resume(Tournament $tournament, ResumeTableAllocationAction $resume): JsonResponse
    {
        $resume($tournament);

        return $this->overview($tournament);
    }

    public function recalculate(Tournament $tournament, RecalculateTableAllocationAction $recalculate): JsonResponse
    {
        $recalculate($tournament);

        return $this->overview($tournament);
    }

    private function overview(Tournament $tournament): JsonResponse
    {
        return response()->json([
            'data' => BuildTableAllocationPayload::forTournament($tournament),
        ]);
    }
}
