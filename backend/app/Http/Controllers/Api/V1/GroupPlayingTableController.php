<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Group\MoveGroupPlayingTableAction;
use App\Http\Controllers\Controller;
use App\Http\Requests\Group\MoveGroupPlayingTableRequest;
use App\Models\Group;
use App\Support\Group\BuildGroupPlayingTablePayload;
use App\Support\Group\GroupPlayingTableGuard;
use Illuminate\Http\JsonResponse;

/**
 * Mesa de un grupo en la asignación automática (TABLES-3): estado y traslado.
 */
class GroupPlayingTableController extends Controller
{
    public function status(Group $group): JsonResponse
    {
        GroupPlayingTableGuard::ensureTableAllocationGroup($group);

        return response()->json([
            'data' => BuildGroupPlayingTablePayload::status($group),
        ]);
    }

    public function update(
        MoveGroupPlayingTableRequest $request,
        Group $group,
        MoveGroupPlayingTableAction $move,
    ): JsonResponse {
        $group = $move($group, (int) $request->validated('playing_table_id'));

        return response()->json([
            'data' => BuildGroupPlayingTablePayload::status($group),
        ]);
    }
}
