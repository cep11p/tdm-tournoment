<?php

namespace App\Actions\PlayingTable;

use App\Models\PlayingTable;
use App\Models\Tournament;
use App\Support\Group\GroupPlayingTableGuard;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

final class DeletePlayingTableAction
{
    public function __invoke(Tournament $tournament, PlayingTable $playingTable): void
    {
        if ((int) $playingTable->tournament_id !== (int) $tournament->id) {
            throw new NotFoundHttpException;
        }

        TournamentLifecycleGuard::ensureMutable($tournament);

        DB::transaction(function () use ($tournament, $playingTable): void {
            // Locks: Tournament → PlayingTable (orden global de TABLES-3).
            Tournament::query()->whereKey($tournament->id)->lockForUpdate()->firstOrFail();

            $playingTable = PlayingTable::query()
                ->whereKey($playingTable->id)
                ->lockForUpdate()
                ->firstOrFail();

            if ($playingTable->reservingGroup()->exists()) {
                throw ValidationException::withMessages([
                    'playing_table' => [GroupPlayingTableGuard::DELETE_RESERVED_TABLE_MESSAGE],
                ]);
            }

            $playingTable->delete();
        });
    }
}
