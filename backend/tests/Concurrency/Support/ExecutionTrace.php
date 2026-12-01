<?php

namespace Tests\Concurrency\Support;

use Illuminate\Database\Connection;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Database\Events\TransactionBeginning;
use Illuminate\Database\Events\TransactionCommitted;
use Illuminate\Database\Events\TransactionCommitting;
use Illuminate\Database\Events\TransactionRolledBack;
use Illuminate\Foundation\Application;

/**
 * Traza de ejecución de un actor en su conexión principal: cada sentencia
 * (registrada antes de ejecutarse y marcada al completarse) y los eventos de
 * transacción (BEGIN, COMMIT, ROLLBACK), con marca de tiempo del reloj del
 * contenedor. Una sentencia sin completar seguida de ROLLBACK es la que
 * falló; un ROLLBACK seguido de un nuevo BEGIN indica un reintento.
 *
 * Las sentencias de control del harness no se registran.
 */
final class ExecutionTrace
{
    private const MAX_ENTRIES = 600;

    /** @var list<array{t: float, kind: string, sql?: string, ok?: bool, ms?: float}> */
    private array $entries = [];

    private bool $truncated = false;

    public static function install(Application $app, Connection $main): self
    {
        $trace = new self;
        $name = $main->getName();

        $main->beforeExecuting(static function (string $sql) use ($trace): void {
            if (! str_contains($sql, ControlConnections::MARKER)) {
                $trace->add(['kind' => 'sql', 'sql' => mb_substr(preg_replace('/\s+/', ' ', $sql) ?? $sql, 0, 240), 'ok' => false]);
            }
        });

        $events = $app['events'];

        $events->listen(QueryExecuted::class, static function (QueryExecuted $event) use ($trace, $name): void {
            if ($event->connectionName === $name && ! str_contains($event->sql, ControlConnections::MARKER)) {
                $trace->markLastStatementDone((float) $event->time);
            }
        });

        // COMMITTING marca el commit real (antes del COMMIT de PDO). COMMIT
        // (TransactionCommitted) llega después de los callbacks afterCommit,
        // por ejemplo después de la reconciliación anidada.
        foreach ([
            TransactionBeginning::class => 'BEGIN',
            TransactionCommitting::class => 'COMMITTING',
            TransactionCommitted::class => 'COMMIT',
            TransactionRolledBack::class => 'ROLLBACK',
        ] as $class => $kind) {
            $events->listen($class, static function (object $event) use ($trace, $name, $kind): void {
                if ($event->connectionName === $name) {
                    $trace->add(['kind' => $kind]);
                }
            });
        }

        return $trace;
    }

    /**
     * @return array{entries: list<array<string, mixed>>, truncated: bool}
     */
    public function toArray(): array
    {
        return ['entries' => $this->entries, 'truncated' => $this->truncated];
    }

    /**
     * @param  array<string, mixed>  $entry
     */
    private function add(array $entry): void
    {
        if (count($this->entries) >= self::MAX_ENTRIES) {
            $this->truncated = true;

            return;
        }

        $this->entries[] = ['t' => microtime(true), ...$entry];
    }

    private function markLastStatementDone(float $milliseconds): void
    {
        for ($index = count($this->entries) - 1; $index >= 0; $index--) {
            if ($this->entries[$index]['kind'] === 'sql' && ! $this->entries[$index]['ok']) {
                $this->entries[$index]['ok'] = true;
                $this->entries[$index]['ms'] = $milliseconds;

                return;
            }
        }
    }
}
