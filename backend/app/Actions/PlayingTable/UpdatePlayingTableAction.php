<?php

namespace App\Actions\PlayingTable;

use App\Models\PlayingTable;
use App\Models\Tournament;
use App\Support\Group\GroupPlayingTableGuard;
use App\Support\PlayingTable\TableAllocationScheduler;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

final class UpdatePlayingTableAction
{
    /**
     * @param  array{number?: int, name?: string|null, active?: bool, sort_order?: int}  $payload
     */
    public function __invoke(Tournament $tournament, PlayingTable $playingTable, array $payload): PlayingTable
    {
        if ((int) $playingTable->tournament_id !== (int) $tournament->id) {
            throw new NotFoundHttpException;
        }

        TournamentLifecycleGuard::ensureMutable($tournament);

        return DB::transaction(function () use ($tournament, $playingTable, $payload): PlayingTable {
            // Locks: Tournament → PlayingTable. El lock del torneo serializa con el
            // reconciliador; la consulta del grupo asignado no necesita bloquear Group.
            Tournament::query()->whereKey($tournament->id)->lockForUpdate()->firstOrFail();

            $playingTable = PlayingTable::query()
                ->whereKey($playingTable->id)
                ->lockForUpdate()
                ->firstOrFail();

            if (array_key_exists('active', $payload) && ! (bool) $payload['active']) {
                $this->ensureCanDeactivate($playingTable);
            }

            try {
                $playingTable->fill($payload);
                $playingTable->save();
            } catch (UniqueConstraintViolationException) {
                throw ValidationException::withMessages([
                    'number' => [CreatePlayingTableAction::DUPLICATE_NUMBER_MESSAGE],
                ]);
            }

            TableAllocationScheduler::afterCommit((int) $tournament->id);

            return $playingTable->refresh();
        });
    }

    private function ensureCanDeactivate(PlayingTable $playingTable): void
    {
        if ($playingTable->reservingGroup()->exists()) {
            throw ValidationException::withMessages([
                'playing_table' => [GroupPlayingTableGuard::DEACTIVATE_RESERVED_TABLE_MESSAGE],
            ]);
        }
    }
}
