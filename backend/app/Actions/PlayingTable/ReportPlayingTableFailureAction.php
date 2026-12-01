<?php

namespace App\Actions\PlayingTable;

use App\Enums\GroupTableMoveReason;
use App\Enums\GroupTableReleaseReason;
use App\Enums\PlayingTableFailureOutcome;
use App\Enums\TableAllocationTrigger;
use App\Models\Group;
use App\Models\PlayingTable;
use App\Models\Tournament;
use App\Support\Group\GroupPlayingTableGuard;
use App\Support\PlayingTable\TableAllocation;
use App\Support\PlayingTable\TableAllocationAuditor;
use App\Support\PlayingTable\TableAllocationScheduler;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/**
 * Falla de mesa (TABLES-3, regla 20). Desactiva la mesa y, si un grupo la
 * usaba:
 *  - con destino, lo traslada a esa mesa activa y libre;
 *  - sin destino, lo devuelve a la cola con su `table_queued_at` original,
 *    con prioridad frente a los grupos que entraron después.
 *
 * Nunca desplaza a otro grupo. Se permite con la asignación en pausa.
 *
 * Locks: Tournament → Group afectado → PlayingTable (fallada y destino, por id
 * ascendente). El grupo que usa la mesa se lee sin bloquear después del lock
 * del torneo: toda escritura de `groups.playing_table_id` toma antes ese lock.
 * La reconciliación posterior al commit (trigger `table_failure`) asigna las
 * mesas libres respetando la cola.
 */
final class ReportPlayingTableFailureAction
{
    public function __construct(
        private readonly TableAllocationAuditor $auditor,
    ) {}

    public function __invoke(
        Tournament $tournament,
        PlayingTable $playingTable,
        ?int $targetPlayingTableId = null,
        ?string $reason = null,
    ): void {
        if ((int) $playingTable->tournament_id !== (int) $tournament->id) {
            throw new NotFoundHttpException;
        }

        TableAllocation::ensureEnabled();
        TournamentLifecycleGuard::ensureMutable($tournament);

        DB::transaction(function () use ($tournament, $playingTable, $targetPlayingTableId, $reason): void {
            $tournament = Tournament::query()
                ->whereKey($tournament->id)
                ->lockForUpdate()
                ->firstOrFail();

            TournamentLifecycleGuard::ensureMutable($tournament);

            $affectedGroupId = Group::query()
                ->where('playing_table_id', $playingTable->id)
                ->value('id');

            $group = $affectedGroupId !== null
                ? Group::query()->whereKey($affectedGroupId)->lockForUpdate()->firstOrFail()
                : null;

            $target = null;
            $tableIds = [(int) $playingTable->id];

            if ($group !== null && $targetPlayingTableId !== null) {
                $tableIds[] = $targetPlayingTableId;
            }

            $tables = PlayingTable::query()
                ->whereKey($tableIds)
                ->orderBy('id')
                ->lockForUpdate()
                ->get()
                ->keyBy('id');

            $failed = $tables->get((int) $playingTable->id);

            if (! $failed->active) {
                throw ValidationException::withMessages([
                    'playing_table' => [GroupPlayingTableGuard::TABLE_ALREADY_INACTIVE_MESSAGE],
                ]);
            }

            // La mesa fallada no es un destino válido: queda inactiva.
            if ($group !== null && $targetPlayingTableId === (int) $failed->id) {
                throw ValidationException::withMessages([
                    'target_playing_table_id' => [GroupPlayingTableGuard::TABLE_INACTIVE_MESSAGE],
                ]);
            }

            if ($group !== null && $targetPlayingTableId !== null) {
                $target = GroupPlayingTableGuard::ensureMoveTarget(
                    $tables->get($targetPlayingTableId),
                    (int) $tournament->id,
                    (int) $group->id,
                    'target_playing_table_id',
                );
            }

            $outcome = match (true) {
                $group === null => PlayingTableFailureOutcome::None,
                $target !== null => PlayingTableFailureOutcome::Moved,
                default => PlayingTableFailureOutcome::Queued,
            };

            $assignedAt = $group?->table_assigned_at?->toISOString();

            if ($group !== null) {
                $group->load('competition');
                $group->playing_table_id = $target?->id;

                // Vuelve a la cola: conserva table_queued_at (prioridad original).
                if ($target === null) {
                    $group->table_assigned_at = null;
                }

                try {
                    $group->save();
                } catch (UniqueConstraintViolationException) {
                    throw ValidationException::withMessages([
                        'target_playing_table_id' => [GroupPlayingTableGuard::TABLE_ASSIGNED_TO_OTHER_GROUP_MESSAGE],
                    ]);
                }

                $group->setRelation('playingTable', $target);
            }

            $failed->active = false;
            $failed->save();

            $this->auditor->failureReported($tournament, $failed, $group, $outcome, $target, $reason);

            if ($outcome === PlayingTableFailureOutcome::Moved) {
                $this->auditor->moved($group, $failed, $target, GroupTableMoveReason::TableFailure);
            } elseif ($outcome === PlayingTableFailureOutcome::Queued) {
                $this->auditor->released(
                    $group,
                    $failed,
                    $assignedAt,
                    GroupTableReleaseReason::TableFailure,
                    TableAllocationTrigger::TableFailure,
                );
            }

            TableAllocationScheduler::afterCommit((int) $tournament->id, TableAllocationTrigger::TableFailure);
        });
    }
}
