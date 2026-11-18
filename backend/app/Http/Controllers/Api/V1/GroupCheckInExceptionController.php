<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Group\GrantGroupCheckInExceptionAction;
use App\Actions\Group\RevokeGroupCheckInExceptionAction;
use App\Http\Controllers\Controller;
use App\Http\Requests\Group\GroupCheckInExceptionRequest;
use App\Models\Group;
use App\Support\Group\BuildGroupPlayingTablePayload;
use Illuminate\Http\JsonResponse;

/**
 * Habilitación excepcional de un grupo (TABLES-3). Ambas operaciones
 * responden con el estado del grupo, ya reconciliado.
 */
class GroupCheckInExceptionController extends Controller
{
    public function store(
        GroupCheckInExceptionRequest $request,
        Group $group,
        GrantGroupCheckInExceptionAction $grant,
    ): JsonResponse {
        $group = $grant($group, $request->reason());

        return response()->json([
            'data' => BuildGroupPlayingTablePayload::status($group),
        ]);
    }

    public function destroy(
        GroupCheckInExceptionRequest $request,
        Group $group,
        RevokeGroupCheckInExceptionAction $revoke,
    ): JsonResponse {
        $group = $revoke($group, $request->reason());

        return response()->json([
            'data' => BuildGroupPlayingTablePayload::status($group),
        ]);
    }
}
