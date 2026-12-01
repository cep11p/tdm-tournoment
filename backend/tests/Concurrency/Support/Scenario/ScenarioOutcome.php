<?php

namespace Tests\Concurrency\Support\Scenario;

use Illuminate\Database\Connection;
use Tests\Concurrency\Support\ActorResult;
use Tests\Concurrency\Support\Exceptions\BarrierTimeoutException;

/**
 * Resultado de un escenario de concurrencia, para el diagnóstico y el
 * informe: clasificación de cada actor, línea de tiempo de las
 * transacciones de todos los actores, auditoría producida y estado final
 * confirmado (antes de cualquier reconciliación adicional).
 *
 * Clasificación de cada actor:
 *  - ok: terminó sin errores ni reintentos.
 *  - ok_after_retry: terminó bien después de revertir y reintentar una
 *    transacción (error recuperado mediante retry).
 *  - expected_error: terminó con un error declarado como esperado.
 *  - unrecovered_error: terminó con un error de la aplicación o de MariaDB
 *    no esperado (incluidos 1020, 1205 y 1213: ninguno se acepta por defecto).
 *  - harness_error: falló la infraestructura (arranque, barrera, proceso).
 */
final class ScenarioOutcome
{
    public const OK = 'ok';

    public const OK_AFTER_RETRY = 'ok_after_retry';

    public const EXPECTED_ERROR = 'expected_error';

    public const UNRECOVERED_ERROR = 'unrecovered_error';

    public const HARNESS_ERROR = 'harness_error';

    /**
     * @param  array<string, ActorResult>  $results
     * @param  array<string, string>  $classification
     * @param  list<string>  $finalState
     */
    private function __construct(
        public readonly string $scenario,
        public readonly array $results,
        public readonly array $classification,
        public readonly AuditTrail $audit,
        public readonly array $finalState,
    ) {}

    /**
     * @param  array<string, ActorResult>  $results
     * @param  array<string, list<int|string>>  $expectedErrors  Por actor: códigos de MariaDB o clases.
     */
    public static function capture(
        string $scenario,
        Connection $connection,
        int $tournamentId,
        int $auditFromId,
        array $results,
        array $expectedErrors = [],
    ): self {
        $classification = [];

        foreach ($results as $actor => $result) {
            $classification[$actor] = self::classify($result, $expectedErrors[$actor] ?? []);
        }

        return new self(
            $scenario,
            $results,
            $classification,
            AuditTrail::since($connection, $tournamentId, $auditFromId),
            self::finalState($connection, $tournamentId),
        );
    }

    /**
     * Actores con errores no aceptables (no recuperados o del harness).
     *
     * @return array<string, string>
     */
    public function problems(): array
    {
        return array_filter(
            $this->classification,
            static fn (string $class): bool => in_array($class, [self::UNRECOVERED_ERROR, self::HARNESS_ERROR], true),
        );
    }

    public function describe(): string
    {
        $lines = ["Escenario: {$this->scenario}", 'Actores:'];

        foreach ($this->results as $actor => $result) {
            $lines[] = '  '.$this->classification[$actor].' — '.str_replace(PHP_EOL, PHP_EOL.'  ', $result->describe());
        }

        $lines[] = 'Línea de tiempo (ms desde el primer evento):';
        $lines[] = $this->timeline();
        $lines[] = 'Auditoría producida:';
        $lines[] = $this->audit->describe();
        $lines[] = 'Estado final confirmado (antes de reconciliaciones adicionales):';
        $lines = [...$lines, ...array_map(static fn (string $line): string => '  '.$line, $this->finalState)];

        return implode(PHP_EOL, $lines);
    }

    /**
     * Orden real de ejecución: transacciones, sentencias con bloqueo o
     * escritura y barreras de todos los actores, por marca de tiempo.
     */
    public function timeline(): string
    {
        $events = [];

        foreach ($this->results as $actor => $result) {
            foreach ($result->traceEntries() as $entry) {
                if ($entry['kind'] !== 'sql') {
                    $events[] = [$entry['t'], $actor, $entry['kind']];

                    continue;
                }

                $sql = (string) $entry['sql'];

                if (preg_match('/for update|lock in share mode|^update |^insert into `(game_sets|activity_log)`|^select `id` from `groups` where `competition_id`/', $sql) !== 1) {
                    continue;
                }

                $events[] = [$entry['t'], $actor, ($entry['ok'] ? '' : '[NO COMPLETADA] ').self::abbreviate($sql)];
            }

            foreach ($result->barriers as $hit) {
                if (isset($hit['arrived_at'])) {
                    $events[] = [(float) $hit['arrived_at'], $actor, "⏸ barrera {$hit['name']}"];
                    $events[] = [(float) $hit['left_at'], $actor, "▶ barrera {$hit['name']}"];
                }
            }
        }

        if ($events === []) {
            return '  (sin traza)';
        }

        usort($events, static fn (array $a, array $b): int => $a[0] <=> $b[0]);
        $origin = $events[0][0];

        return implode(PHP_EOL, array_map(
            static fn (array $event): string => sprintf('  %7.1f %-10s %s', ($event[0] - $origin) * 1000, $event[1], $event[2]),
            $events,
        ));
    }

    /**
     * @param  list<int|string>  $expected
     */
    private static function classify(ActorResult $result, array $expected): string
    {
        if (in_array($result->status, ['harness_error', 'crashed', 'killed'], true)
            || $result->errorClass() === BarrierTimeoutException::class) {
            return self::HARNESS_ERROR;
        }

        if ($result->ok()) {
            return $result->recoveredByRetry() ? self::OK_AFTER_RETRY : self::OK;
        }

        if (in_array($result->driverCode(), $expected, true) || in_array($result->errorClass(), $expected, true)) {
            return self::EXPECTED_ERROR;
        }

        return self::UNRECOVERED_ERROR;
    }

    /**
     * @return list<string>
     */
    private static function finalState(Connection $connection, int $tournamentId): array
    {
        $tournament = $connection->table('tournaments')->where('id', $tournamentId)->first(['table_assignment_paused_at']);
        $lines = ['torneo: pausa='.($tournament->table_assignment_paused_at ?? 'no')];

        foreach ($connection->table('groups')
            ->join('competitions', 'competitions.id', '=', 'groups.competition_id')
            ->leftJoin('playing_tables', 'playing_tables.id', '=', 'groups.playing_table_id')
            ->where('competitions.tournament_id', $tournamentId)
            ->orderBy('groups.id')
            ->get(['groups.id', 'groups.name', 'playing_tables.number', 'groups.table_queued_at', 'groups.table_assigned_at']) as $row) {
            $lines[] = sprintf(
                'grupo %d %s: mesa=%s en_cola_desde=%s asignada=%s',
                $row->id,
                $row->name,
                $row->number ?? '-',
                $row->table_queued_at ?? '-',
                $row->table_assigned_at ?? '-',
            );
        }

        foreach ($connection->table('playing_tables')->where('tournament_id', $tournamentId)->orderBy('number')->get(['id', 'number', 'active']) as $table) {
            $lines[] = sprintf('mesa %d (id %d): %s', $table->number, $table->id, $table->active ? 'activa' : 'inactiva');
        }

        return $lines;
    }

    private static function abbreviate(string $sql): string
    {
        $sql = preg_replace('/`/', '', $sql) ?? $sql;

        return mb_strlen($sql) > 110 ? mb_substr($sql, 0, 110).'…' : $sql;
    }
}
