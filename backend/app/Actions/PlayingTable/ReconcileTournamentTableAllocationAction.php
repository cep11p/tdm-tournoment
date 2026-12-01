<?php

namespace App\Actions\PlayingTable;

use App\Enums\GroupTableReleaseReason;
use App\Enums\TableAllocationTrigger;
use App\Enums\TournamentStatus;
use App\Models\Competition;
use App\Models\Group;
use App\Models\PlayingTable;
use App\Models\Tournament;
use App\Support\Group\GroupTableEligibility;
use App\Support\Group\GroupTableEligibilityResult;
use App\Support\PlayingTable\PlayerAvailability;
use App\Support\PlayingTable\TableAllocation;
use App\Support\PlayingTable\TableAllocationAuditor;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Reconciliador idempotente de la asignación automática de mesas de un torneo
 * (TABLES-3, ADR-003). Recalcula todo el torneo en cada ejecución:
 *
 *  1. Grupos finalizados: liberan la mesa, salen de la cola y pierden la habilitación.
 *  2. Grupos sin mesa: entran al final de la cola al volverse elegibles y salen
 *     al dejar de serlo. Los grupos con mesa la conservan mientras tengan
 *     partidos abiertos.
 *  3. Si el torneo no está en pausa, recorre la cola por (table_queued_at, id)
 *     y asigna a cada grupo la mesa activa y libre de menor número. Los grupos
 *     con algún jugador ocupado se saltean sin perder su prioridad; los
 *     jugadores de cada grupo que recibe mesa quedan ocupados para el resto
 *     de la pasada.
 *
 * Locks: Tournament → Groups (id ascendente) → PlayingTables (id ascendente).
 * A diferencia del orden general del diseño (… → GroupEntries → PlayingTable
 * → Game), no se bloquean inscripciones, integrantes ni partidos: se leen sin
 * bloquear, con la vista consistente que se abre después de tomar el lock del
 * torneo. Toda escritura que los cambia dispara otra reconciliación después de
 * su commit, que espera este lock y vuelve a leer, así que cada intercalación
 * equivale a «reconciliar y luego escribir». Las invariantes de mesas (una
 * mesa por grupo y un grupo por mesa, orden FIFO) dependen solo de filas
 * bloqueadas y del índice único de groups.playing_table_id.
 *
 * Debe invocarse fuera de otra transacción: la vista consistente tiene que
 * abrirse después del lock del torneo.
 */
final class ReconcileTournamentTableAllocationAction
{
    /** Reintentos ante deadlocks o errores de concurrencia. */
    private const ATTEMPTS = 3;

    public function __construct(
        private readonly TableAllocationAuditor $auditor,
    ) {}

    /**
     * @return array{assigned: list<int>, released: list<int>}
     */
    public function __invoke(
        Tournament|int $tournament,
        TableAllocationTrigger $trigger = TableAllocationTrigger::Automatic,
    ): array {
        if (! TableAllocation::enabled()) {
            return ['assigned' => [], 'released' => []];
        }

        $tournamentId = $tournament instanceof Tournament ? (int) $tournament->id : $tournament;

        return DB::transaction(function () use ($tournamentId, $trigger): array {
            $tournament = Tournament::query()
                ->whereKey($tournamentId)
                ->lockForUpdate()
                ->first();

            return $tournament !== null
                ? $this->reconcileLocked($tournament, $trigger)
                : ['assigned' => [], 'released' => []];
        }, self::ATTEMPTS);
    }

    /**
     * Reconcilia un torneo ya bloqueado (`FOR UPDATE`) por la transacción en
     * curso. Lo usa la reanudación, que quita la pausa y reconcilia en una sola
     * transacción para auditar la cantidad de asignaciones.
     *
     * Precondición: antes del lock del torneo, la transacción no hizo lecturas
     * consistentes (sin bloqueo), para que la vista consistente se abra
     * después del lock.
     *
     * @return array{assigned: list<int>, released: list<int>}
     */
    public function reconcileLocked(Tournament $tournament, TableAllocationTrigger $trigger): array
    {
        if (! TableAllocation::enabled()) {
            return ['assigned' => [], 'released' => []];
        }

        $outcome = ['assigned' => [], 'released' => []];

        if ($tournament->status === TournamentStatus::Finished) {
            return $outcome;
        }

        // Los ids se leen primero y se bloquea por clave primaria: así InnoDB toma
        // los locks en orden de id ascendente y no en el de un índice secundario,
        // igual que las acciones que bloquean dos grupos (mover participante).
        $groupIds = Group::query()
            ->whereIn('competition_id', Competition::query()->select('id')->where('tournament_id', $tournament->id))
            ->pluck('id')
            ->all();

        $groups = Group::query()
            ->whereKey($groupIds)
            ->orderBy('id')
            ->lockForUpdate()
            ->get();

        $tableIds = PlayingTable::query()
            ->where('tournament_id', $tournament->id)
            ->pluck('id')
            ->all();

        $tables = PlayingTable::query()
            ->whereKey($tableIds)
            ->orderBy('id')
            ->lockForUpdate()
            ->get()
            ->keyBy('id');

        $groups->load('competition');

        foreach ($groups as $group) {
            $group->competition->setRelation('tournament', $tournament);
        }

        $now = now();
        /** @var array<int, GroupTableEligibilityResult> $evaluations */
        $evaluations = [];

        foreach ($groups as $group) {
            if (! GroupTableEligibility::isSupported($group)) {
                continue;
            }

            $eligibility = GroupTableEligibility::evaluate($group);
            $evaluations[(int) $group->id] = $eligibility;

            if ($eligibility->finished) {
                if ($this->finishGroup($group, $tables, $trigger)) {
                    $outcome['released'][] = (int) $group->id;
                }

                continue;
            }

            // Un grupo con mesa la conserva mientras tenga partidos abiertos.
            if ($group->playing_table_id !== null) {
                continue;
            }

            if ($eligibility->eligible && $group->table_queued_at === null) {
                $group->table_queued_at = $now;
            } elseif (! $eligibility->eligible) {
                $group->table_queued_at = null;
            }

            $group->save();
        }

        if (! $tournament->isTableAssignmentPaused()) {
            $outcome['assigned'] = $this->assignFreeTables($groups, $tables, $evaluations, $trigger, $now);
        }

        return $outcome;
    }

    /**
     * Libera la mesa, sale de la cola y limpia la habilitación excepcional.
     *
     * @param  Collection<int, PlayingTable>  $tables
     */
    private function finishGroup(Group $group, Collection $tables, TableAllocationTrigger $trigger): bool
    {
        $released = false;
        $wasQueued = $group->table_queued_at !== null && $group->playing_table_id === null;
        $table = $group->playing_table_id !== null ? $tables->get((int) $group->playing_table_id) : null;
        $assignedAt = $group->table_assigned_at?->toISOString();
        $exceptionAt = $group->check_in_exception_at?->toISOString();
        $exceptionBy = $group->check_in_exception_by !== null ? (int) $group->check_in_exception_by : null;
        $hadException = $group->hasCheckInException();

        $group->playing_table_id = null;
        $group->table_queued_at = null;
        $group->table_assigned_at = null;
        $group->check_in_exception_at = null;
        $group->check_in_exception_by = null;
        $group->save();
        $group->setRelation('playingTable', null);

        if ($table !== null) {
            $this->auditor->released($group, $table, $assignedAt, GroupTableReleaseReason::Completed, $trigger);
            $released = true;
        }

        if ($hadException) {
            $this->auditor->checkInExceptionRevoked(
                $group,
                $exceptionAt,
                $exceptionBy,
                TableAllocationTrigger::GroupFinished,
                wasQueued: $wasQueued,
                remainsQueued: false,
            );
        }

        return $released;
    }

    /**
     * @param  Collection<int, Group>  $groups
     * @param  Collection<int, PlayingTable>  $tables
     * @param  array<int, GroupTableEligibilityResult>  $evaluations
     * @return list<int>
     */
    private function assignFreeTables(
        Collection $groups,
        Collection $tables,
        array $evaluations,
        TableAllocationTrigger $trigger,
        \DateTimeInterface $now,
    ): array {
        $occupied = $groups
            ->pluck('playing_table_id')
            ->filter()
            ->map(static fn (mixed $id): int => (int) $id)
            ->flip();

        $freeTables = $tables
            ->filter(static fn (PlayingTable $table): bool => $table->active && ! $occupied->has((int) $table->id))
            ->sortBy([['number', 'asc'], ['id', 'asc']])
            ->values();

        $queue = $groups
            ->filter(static fn (Group $group): bool => $group->playing_table_id === null && $group->table_queued_at !== null)
            ->sortBy([
                static fn (Group $a, Group $b): int => $a->table_queued_at <=> $b->table_queued_at,
                static fn (Group $a, Group $b): int => $a->id <=> $b->id,
            ])
            ->values();

        $availability = PlayerAvailability::fromPlayingGroups($groups, $evaluations);
        $assigned = [];
        $skipped = [];

        foreach ($queue as $index => $group) {
            if ($freeTables->isEmpty()) {
                break;
            }

            $playerIds = $evaluations[(int) $group->id]->openGamePlayerIds ?? [];
            $busyPlayerIds = $availability->busyPlayerIds($playerIds, (int) $group->id);

            // Adelantamiento: el grupo bloqueado conserva su table_queued_at.
            if ($busyPlayerIds !== []) {
                $skipped[] = [
                    'group_id' => (int) $group->id,
                    'group_name' => $group->name,
                    'busy_player_ids' => $busyPlayerIds,
                ];

                continue;
            }

            $table = $freeTables->shift();

            $group->playing_table_id = $table->id;
            $group->table_assigned_at = $now;
            $group->save();
            $group->setRelation('playingTable', $table);
            $availability->occupy((int) $group->id, $playerIds);

            $this->auditor->assigned($group, $table, $index + 1, $trigger, $skipped);
            $assigned[] = (int) $group->id;
        }

        return $assigned;
    }
}
