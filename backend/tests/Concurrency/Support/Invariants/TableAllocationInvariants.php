<?php

namespace Tests\Concurrency\Support\Invariants;

use App\Actions\PlayingTable\ReconcileTournamentTableAllocationAction;
use App\Enums\AuditAction;
use App\Enums\TableAllocationTrigger;
use App\Models\Group;
use App\Models\Tournament;
use App\Support\Group\GroupTableEligibility;
use App\Support\PlayingTable\TableAllocationScheduler;
use App\Support\PlayingTable\TableAllocationSnapshot;
use Illuminate\Database\Connection;
use Illuminate\Database\Query\Builder;
use Illuminate\Foundation\Application;
use Tests\Concurrency\Support\ActorResult;
use Tests\Concurrency\Support\ConcurrencyDatabaseGuard;
use Throwable;

/**
 * Invariantes globales de la asignación de mesas (TABLES-3, INV1–INV9).
 *
 * A. Solo lectura (consultas sobre el estado confirmado; no modifican nada):
 *   INV1 una mesa por grupo y un grupo por mesa.
 *   INV2 la mesa es del torneo del grupo y el grupo participa de la asignación.
 *   INV3 las mesas asignadas están activas.
 *   INV4 playing_table_id y table_assigned_at son coherentes.
 *   INV6 ningún jugador con partidos abiertos en dos grupos con mesa, salvo
 *        los conflictos sobrevenidos que el escenario declare permitidos.
 *   INV7 la auditoría (asignada/liberada/trasladada) reconstruye el estado.
 *   INV8 ningún actor registró una falla de reconciliación.
 *   INV9 ningún actor terminó con un error no esperado.
 *
 * B. Ejecuta una Action y puede modificar el estado:
 *   INV5 punto fijo: una reconciliación adicional no cambia nada. Ver
 *        fixpoint(): registra el estado y el trabajo pendiente antes de
 *        reconciliar, para que la reconciliación no oculte una falla previa.
 */
final class TableAllocationInvariants
{
    public const RECONCILE_FAILURE = 'reconcile_failure';

    public function __construct(
        private readonly Application $app,
    ) {}

    /**
     * Invariantes de solo lectura (A): INV1–INV4, INV6 e INV7.
     *
     * @param  list<int>  $allowedPlayerConflicts  Jugadores con conflicto sobrevenido permitido (INV6).
     * @return list<Violation>
     */
    public function readOnly(int $tournamentId, array $allowedPlayerConflicts = []): array
    {
        return [
            ...$this->uniqueTables($tournamentId),
            ...$this->tableBelongsToTournament($tournamentId),
            ...$this->assignedTablesAreActive($tournamentId),
            ...$this->assignmentColumnsAreCoherent($tournamentId),
            ...$this->noPlayerConflicts($tournamentId, $allowedPlayerConflicts),
            ...$this->auditReplaysState($tournamentId),
        ];
    }

    /**
     * Trabajo pendiente que el reconciliador debería haber hecho (solo
     * lectura): la predicción que INV5 registra antes de reconciliar.
     *
     * @return list<Violation>
     */
    public function pendingWork(int $tournamentId): array
    {
        $tournament = Tournament::query()->findOrFail($tournamentId);
        $snapshot = TableAllocationSnapshot::forTournament($tournament);
        $pending = [];
        $waiting = [];

        foreach ($snapshot->groups() as $groupId => $group) {
            $evaluation = $snapshot->evaluation((int) $groupId);

            if ($evaluation === null) {
                continue;
            }

            $context = ['group_id' => (int) $groupId];

            if ($evaluation->finished) {
                if ($group->playing_table_id !== null || $group->table_queued_at !== null || $group->check_in_exception_at !== null) {
                    $pending[] = new Violation('INV5', 'Grupo finalizado que conserva mesa, cola o habilitación.', $context);
                }

                continue;
            }

            if ($group->playing_table_id !== null) {
                continue;
            }

            if ($evaluation->eligible && $group->table_queued_at === null) {
                $pending[] = new Violation('INV5', 'Grupo elegible fuera de la cola.', $context);
            }

            if (! $evaluation->eligible && $group->table_queued_at !== null) {
                $pending[] = new Violation('INV5', 'Grupo no elegible en la cola.', $context);
            }

            if ($snapshot->state((int) $groupId) === TableAllocationSnapshot::STATE_WAITING) {
                $waiting[] = (int) $groupId;
            }
        }

        if (! $tournament->isTableAssignmentPaused() && $waiting !== []) {
            $freeTables = $this->connection()->table('playing_tables')
                ->where('tournament_id', $tournamentId)
                ->where('active', true)
                ->whereNotIn('id', $this->connection()->table('groups')->whereNotNull('playing_table_id')->select('playing_table_id'))
                ->pluck('id')
                ->map(static fn (mixed $id): int => (int) $id)
                ->all();

            if ($freeTables !== []) {
                $pending[] = new Violation('INV5', 'Mesas activas libres con grupos esperando sin bloqueo.', [
                    'free_table_ids' => $freeTables,
                    'waiting_group_ids' => $waiting,
                ]);
            }
        }

        return $pending;
    }

    /**
     * INV5 (B, modifica el estado): captura el estado y lo pendiente,
     * reconcilia (trigger manual_recalculation, para distinguir su
     * auditoría) y compara.
     *
     * @param  list<int>  $allowedPlayerConflicts
     */
    public function fixpoint(int $tournamentId, array $allowedPlayerConflicts = []): FixpointReport
    {
        ConcurrencyDatabaseGuard::ensureSafe($this->app);

        $connection = $this->connection();
        $violationsBefore = $this->readOnly($tournamentId, $allowedPlayerConflicts);
        $pendingBefore = $this->pendingWork($tournamentId);
        $before = AllocationState::capture($connection, $tournamentId);
        $outcome = null;
        $error = null;

        try {
            $outcome = $this->app->make(ReconcileTournamentTableAllocationAction::class)(
                $tournamentId,
                TableAllocationTrigger::ManualRecalculation,
            );
        } catch (Throwable $exception) {
            $error = $exception::class.': '.$exception->getMessage();
        }

        $after = AllocationState::capture($connection, $tournamentId);

        $auditEvents = $connection->table('activity_log')
            ->where('id', '>', $before->lastActivityId)
            ->orderBy('id')
            ->get(['id', 'description', 'subject_id'])
            ->map(static fn (object $row): string => sprintf('#%d %s (sujeto %s)', $row->id, $row->description, $row->subject_id))
            ->all();

        return new FixpointReport(
            $violationsBefore,
            $pendingBefore,
            $outcome,
            $before->changesTo($after),
            $auditEvents,
            $this->readOnly($tournamentId, $allowedPlayerConflicts),
            $error,
        );
    }

    /**
     * INV8 e INV9 (A): resultados de los actores.
     *
     * @param  array<string, ActorResult>  $results
     * @param  array<string, list<int|string>>  $expectedErrors  Por actor: códigos de MariaDB,
     *                                                           clases de excepción o RECONCILE_FAILURE.
     * @return list<Violation>
     */
    public function actorResults(array $results, array $expectedErrors = []): array
    {
        $violations = [];

        foreach ($results as $actor => $result) {
            $expected = $expectedErrors[$actor] ?? [];

            foreach ($result->logs as $log) {
                if (($log['message'] ?? null) === TableAllocationScheduler::FAILURE_LOG_MESSAGE
                    && ! in_array(self::RECONCILE_FAILURE, $expected, true)) {
                    $violations[] = new Violation('INV8', "El actor {$actor} registró una falla de reconciliación.", [
                        'exception' => $log['exception'] ?? null,
                        'context' => $log['context'] ?? [],
                    ]);
                }
            }

            if ($result->ok()) {
                continue;
            }

            $matches = $result->status === 'error'
                && (in_array($result->driverCode(), $expected, true) || in_array($result->errorClass(), $expected, true));

            if (! $matches) {
                $violations[] = new Violation('INV9', "El actor {$actor} terminó con un error no esperado.", [
                    'status' => $result->status,
                    'error' => $result->error,
                ]);
            }
        }

        return $violations;
    }

    /**
     * Verificación completa: A (solo lectura) y, si se pide, B (INV5).
     *
     * @param  array<string, ActorResult>  $results
     * @param  array<string, list<int|string>>  $expectedErrors
     * @param  list<int>  $allowedPlayerConflicts
     */
    public function verify(
        int $tournamentId,
        array $results = [],
        array $expectedErrors = [],
        array $allowedPlayerConflicts = [],
        bool $fixpoint = true,
    ): InvariantReport {
        $actorViolations = $this->actorResults($results, $expectedErrors);

        if ($fixpoint) {
            $report = $this->fixpoint($tournamentId, $allowedPlayerConflicts);

            return new InvariantReport($report->violationsBefore, $actorViolations, $report);
        }

        return new InvariantReport($this->readOnly($tournamentId, $allowedPlayerConflicts), $actorViolations, null);
    }

    /**
     * @return list<Violation>
     */
    private function uniqueTables(int $tournamentId): array
    {
        return $this->tournamentGroups($tournamentId)
            ->whereNotNull('groups.playing_table_id')
            ->groupBy('groups.playing_table_id')
            ->havingRaw('COUNT(*) > 1')
            ->get(['groups.playing_table_id'])
            ->map(static fn (object $row): Violation => new Violation('INV1', 'Mesa asignada a más de un grupo.', [
                'playing_table_id' => (int) $row->playing_table_id,
            ]))
            ->all();
    }

    /**
     * @return list<Violation>
     */
    private function tableBelongsToTournament(int $tournamentId): array
    {
        $violations = $this->tournamentGroups($tournamentId)
            ->join('playing_tables', 'playing_tables.id', '=', 'groups.playing_table_id')
            ->whereColumn('playing_tables.tournament_id', '<>', 'competitions.tournament_id')
            ->get(['groups.id', 'groups.playing_table_id', 'playing_tables.tournament_id'])
            ->map(static fn (object $row): Violation => new Violation('INV2', 'El grupo tiene una mesa de otro torneo.', [
                'group_id' => (int) $row->id,
                'playing_table_id' => (int) $row->playing_table_id,
                'table_tournament_id' => (int) $row->tournament_id,
            ]))
            ->all();

        $groupIds = $this->tournamentGroups($tournamentId)->whereNotNull('groups.playing_table_id')->pluck('groups.id');

        foreach (Group::query()->with('competition')->whereKey($groupIds)->get() as $group) {
            if (! GroupTableEligibility::isSupported($group)) {
                $violations[] = new Violation('INV2', 'Grupo sin asignación automática (no singles/dobles con fase de grupos) con mesa.', [
                    'group_id' => (int) $group->id,
                ]);
            }
        }

        return $violations;
    }

    /**
     * @return list<Violation>
     */
    private function assignedTablesAreActive(int $tournamentId): array
    {
        return $this->tournamentGroups($tournamentId)
            ->join('playing_tables', 'playing_tables.id', '=', 'groups.playing_table_id')
            ->where('playing_tables.active', false)
            ->get(['groups.id', 'groups.playing_table_id'])
            ->map(static fn (object $row): Violation => new Violation('INV3', 'Grupo con una mesa inactiva.', [
                'group_id' => (int) $row->id,
                'playing_table_id' => (int) $row->playing_table_id,
            ]))
            ->all();
    }

    /**
     * @return list<Violation>
     */
    private function assignmentColumnsAreCoherent(int $tournamentId): array
    {
        return $this->tournamentGroups($tournamentId)
            ->whereRaw('(groups.playing_table_id IS NULL) <> (groups.table_assigned_at IS NULL)')
            ->get(['groups.id', 'groups.playing_table_id', 'groups.table_assigned_at'])
            ->map(static fn (object $row): Violation => new Violation('INV4', 'playing_table_id y table_assigned_at incoherentes.', [
                'group_id' => (int) $row->id,
                'playing_table_id' => $row->playing_table_id,
                'table_assigned_at' => $row->table_assigned_at,
            ]))
            ->all();
    }

    /**
     * @param  list<int>  $allowed
     * @return list<Violation>
     */
    private function noPlayerConflicts(int $tournamentId, array $allowed): array
    {
        $snapshot = TableAllocationSnapshot::forTournament(Tournament::query()->findOrFail($tournamentId));
        $violations = [];

        foreach ($snapshot->warnings() as $warning) {
            if (($warning['code'] ?? null) !== 'player_conflict' || in_array((int) $warning['player_id'], $allowed, true)) {
                continue;
            }

            $violations[] = new Violation('INV6', 'Jugador con partidos abiertos en dos grupos con mesa.', [
                'player_id' => (int) $warning['player_id'],
                'group_ids' => $warning['group_ids'],
            ]);
        }

        return $violations;
    }

    /**
     * Reconstruye la ocupación de mesas desde la auditoría del torneo (en
     * orden de id) y la compara con el estado actual.
     *
     * @return list<Violation>
     */
    private function auditReplaysState(int $tournamentId): array
    {
        $events = $this->connection()->table('activity_log')
            ->where('log_name', 'groups')
            ->whereIn('description', [
                AuditAction::GROUP_PLAYING_TABLE_ASSIGNED->value,
                AuditAction::GROUP_PLAYING_TABLE_RELEASED->value,
                AuditAction::GROUP_PLAYING_TABLE_MOVED->value,
            ])
            ->where('properties->context->tournament_id', $tournamentId)
            ->orderBy('id')
            ->get(['id', 'description', 'subject_id', 'properties']);

        /** @var array<int, int|null> $tableOf */
        $tableOf = [];
        /** @var array<int, int> $holderOf */
        $holderOf = [];
        $violations = [];

        foreach ($events as $event) {
            $groupId = (int) $event->subject_id;
            $summary = (array) (json_decode((string) $event->properties, true)['summary'] ?? []);
            $current = $tableOf[$groupId] ?? null;
            $context = ['activity_id' => (int) $event->id, 'group_id' => $groupId];

            switch ($event->description) {
                case AuditAction::GROUP_PLAYING_TABLE_ASSIGNED->value:
                    $table = (int) ($summary['playing_table_id'] ?? 0);

                    if ($current !== null) {
                        $violations[] = new Violation('INV7', 'Asignación auditada a un grupo que ya tenía mesa.', $context + ['previous_table_id' => $current]);
                    }

                    if (isset($holderOf[$table]) && $holderOf[$table] !== $groupId) {
                        $violations[] = new Violation('INV7', 'Asignación auditada de una mesa ocupada por otro grupo.', $context + ['playing_table_id' => $table, 'holder_group_id' => $holderOf[$table]]);
                    }

                    $tableOf[$groupId] = $table;
                    $holderOf[$table] = $groupId;
                    break;

                case AuditAction::GROUP_PLAYING_TABLE_RELEASED->value:
                    $table = (int) ($summary['playing_table_id'] ?? 0);

                    if ($current !== $table) {
                        $violations[] = new Violation('INV7', 'Liberación auditada de una mesa que el grupo no tenía.', $context + ['playing_table_id' => $table, 'previous_table_id' => $current]);
                    }

                    if (($holderOf[$table] ?? null) === $groupId) {
                        unset($holderOf[$table]);
                    }

                    $tableOf[$groupId] = null;
                    break;

                case AuditAction::GROUP_PLAYING_TABLE_MOVED->value:
                    $from = (int) ($summary['from_playing_table_id'] ?? 0);
                    $to = (int) ($summary['to_playing_table_id'] ?? 0);

                    if ($current !== $from) {
                        $violations[] = new Violation('INV7', 'Traslado auditado desde una mesa que el grupo no tenía.', $context + ['from_table_id' => $from, 'previous_table_id' => $current]);
                    }

                    if (isset($holderOf[$to]) && $holderOf[$to] !== $groupId) {
                        $violations[] = new Violation('INV7', 'Traslado auditado a una mesa ocupada por otro grupo.', $context + ['to_table_id' => $to, 'holder_group_id' => $holderOf[$to]]);
                    }

                    if (($holderOf[$from] ?? null) === $groupId) {
                        unset($holderOf[$from]);
                    }

                    $tableOf[$groupId] = $to;
                    $holderOf[$to] = $groupId;
                    break;
            }
        }

        foreach ($this->tournamentGroups($tournamentId)->get(['groups.id', 'groups.playing_table_id']) as $row) {
            $actual = $row->playing_table_id === null ? null : (int) $row->playing_table_id;
            $audited = $tableOf[(int) $row->id] ?? null;

            if ($actual !== $audited) {
                $violations[] = new Violation('INV7', 'La mesa del grupo no coincide con la reconstruida desde la auditoría.', [
                    'group_id' => (int) $row->id,
                    'actual_table_id' => $actual,
                    'audited_table_id' => $audited,
                ]);
            }
        }

        return $violations;
    }

    private function tournamentGroups(int $tournamentId): Builder
    {
        return $this->connection()->table('groups')
            ->join('competitions', 'competitions.id', '=', 'groups.competition_id')
            ->where('competitions.tournament_id', $tournamentId);
    }

    private function connection(): Connection
    {
        return $this->app['db']->connection(ConcurrencyDatabaseGuard::CONNECTION);
    }
}
