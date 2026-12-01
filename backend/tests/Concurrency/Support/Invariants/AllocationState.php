<?php

namespace Tests\Concurrency\Support\Invariants;

use Illuminate\Database\Connection;

/**
 * Foto del estado confirmado de la asignación de mesas de un torneo (solo
 * lectura): pausa, columnas de asignación de cada grupo, mesas activas y
 * último evento de auditoría. Permite comparar antes y después de una
 * reconciliación.
 */
final class AllocationState
{
    private const GROUP_COLUMNS = ['playing_table_id', 'table_queued_at', 'table_assigned_at', 'check_in_exception_at'];

    /**
     * @param  array<int, array<string, mixed>>  $groups
     * @param  array<int, bool>  $tables
     */
    private function __construct(
        public readonly ?string $pausedAt,
        public readonly array $groups,
        public readonly array $tables,
        public readonly int $lastActivityId,
    ) {}

    public static function capture(Connection $connection, int $tournamentId): self
    {
        $groups = [];

        foreach ($connection->table('groups')
            ->join('competitions', 'competitions.id', '=', 'groups.competition_id')
            ->where('competitions.tournament_id', $tournamentId)
            ->orderBy('groups.id')
            ->get(['groups.id', ...array_map(static fn (string $column): string => 'groups.'.$column, self::GROUP_COLUMNS)]) as $row) {
            $groups[(int) $row->id] = array_map(
                static fn (mixed $value): ?string => $value === null ? null : (string) $value,
                array_intersect_key((array) $row, array_flip(self::GROUP_COLUMNS)),
            );
        }

        $tables = $connection->table('playing_tables')
            ->where('tournament_id', $tournamentId)
            ->orderBy('id')
            ->pluck('active', 'id')
            ->map(static fn (mixed $active): bool => (bool) $active)
            ->all();

        $pausedAt = $connection->table('tournaments')->where('id', $tournamentId)->value('table_assignment_paused_at');

        return new self(
            $pausedAt === null ? null : (string) $pausedAt,
            $groups,
            $tables,
            (int) $connection->table('activity_log')->max('id'),
        );
    }

    /**
     * Cambios entre esta foto y una posterior.
     *
     * @return list<string>
     */
    public function changesTo(self $after): array
    {
        $changes = [];

        if ($this->pausedAt !== $after->pausedAt) {
            $changes[] = sprintf('torneo: pausa %s → %s', $this->pausedAt ?? 'null', $after->pausedAt ?? 'null');
        }

        foreach ($this->groups + $after->groups as $groupId => $_) {
            $before = $this->groups[$groupId] ?? null;
            $now = $after->groups[$groupId] ?? null;

            if ($before === null || $now === null) {
                $changes[] = sprintf('grupo %d: %s', $groupId, $before === null ? 'apareció' : 'desapareció');

                continue;
            }

            foreach (self::GROUP_COLUMNS as $column) {
                if ($before[$column] !== $now[$column]) {
                    $changes[] = sprintf('grupo %d: %s %s → %s', $groupId, $column, $before[$column] ?? 'null', $now[$column] ?? 'null');
                }
            }
        }

        foreach ($this->tables + $after->tables as $tableId => $_) {
            if (($this->tables[$tableId] ?? null) !== ($after->tables[$tableId] ?? null)) {
                $changes[] = sprintf('mesa %d: activa %s → %s', $tableId, json_encode($this->tables[$tableId] ?? null), json_encode($after->tables[$tableId] ?? null));
            }
        }

        return $changes;
    }
}
