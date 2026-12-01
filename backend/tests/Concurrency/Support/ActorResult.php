<?php

namespace Tests\Concurrency\Support;

use Symfony\Component\Process\Process;

/**
 * Resultado de un actor, leído de la línea ActorResult::MARKER de su salida.
 *
 * Estados: `ok` (tarea terminada), `error` (la tarea lanzó una excepción),
 * `harness_error` (falló la infraestructura del actor), `crashed` (terminó
 * sin informar resultado) y `killed` (detenido por el orquestador).
 */
final class ActorResult
{
    public const MARKER = '@@ACTOR_RESULT@@';

    /**
     * @param  array<string, mixed>|null  $error  Ver ActorError::describe().
     * @param  list<array<string, mixed>>  $barriers  Barreras por las que pasó.
     * @param  list<array<string, mixed>>  $logs  Logs emitidos durante la tarea.
     */
    public function __construct(
        public readonly string $actor,
        public readonly string $status,
        public readonly mixed $result,
        public readonly ?array $error,
        public readonly ?int $connectionId,
        public readonly ?int $lockWaitTimeout,
        public readonly array $barriers,
        public readonly array $logs,
        public readonly ?int $durationMs,
        public readonly ?int $exitCode,
        public readonly string $stdout,
        public readonly string $stderr,
        public readonly array $trace = [],
    ) {}

    /**
     * Entradas de la traza de ejecución (ver ExecutionTrace).
     *
     * @return list<array<string, mixed>>
     */
    public function traceEntries(): array
    {
        return (array) ($this->trace['entries'] ?? []);
    }

    public function count(string $kind): int
    {
        return count(array_filter($this->traceEntries(), static fn (array $entry): bool => $entry['kind'] === $kind));
    }

    /**
     * Sentencias que no se completaron (fallaron o quedaron interrumpidas).
     *
     * @return list<string>
     */
    public function failedStatements(): array
    {
        return array_values(array_map(
            static fn (array $entry): string => (string) $entry['sql'],
            array_filter($this->traceEntries(), static fn (array $entry): bool => $entry['kind'] === 'sql' && ! $entry['ok']),
        ));
    }

    /**
     * true si alguna transacción se revirtió y la tarea terminó bien: error
     * recuperado por un reintento (por ejemplo, DB::transaction con varios intentos).
     */
    public function recoveredByRetry(): bool
    {
        return $this->ok() && $this->count('ROLLBACK') > 0;
    }

    public static function fromProcess(string $actor, Process $process, ?string $forcedStatus = null): self
    {
        $stdout = $process->getOutput();
        $payload = null;

        foreach (array_reverse(explode(PHP_EOL, $stdout)) as $line) {
            if (str_starts_with($line, self::MARKER)) {
                $payload = json_decode(substr($line, strlen(self::MARKER)), true);
                break;
            }
        }

        $payload = is_array($payload) ? $payload : [];

        return new self(
            actor: $actor,
            status: $forcedStatus ?? (string) ($payload['status'] ?? 'crashed'),
            result: $payload['result'] ?? null,
            error: $payload['error'] ?? null,
            connectionId: isset($payload['connection_id']) ? (int) $payload['connection_id'] : null,
            lockWaitTimeout: isset($payload['lock_wait_timeout']) ? (int) $payload['lock_wait_timeout'] : null,
            barriers: (array) ($payload['barriers'] ?? []),
            logs: (array) ($payload['logs'] ?? []),
            durationMs: isset($payload['duration_ms']) ? (int) $payload['duration_ms'] : null,
            exitCode: $process->isTerminated() ? $process->getExitCode() : null,
            stdout: $stdout,
            stderr: $process->getErrorOutput(),
            trace: (array) ($payload['trace'] ?? []),
        );
    }

    public function ok(): bool
    {
        return $this->status === 'ok';
    }

    public function driverCode(): ?int
    {
        return isset($this->error['driver_code']) ? (int) $this->error['driver_code'] : null;
    }

    public function errorClass(): ?string
    {
        return $this->error['class'] ?? null;
    }

    public function isConcurrencyError(): bool
    {
        return (bool) ($this->error['concurrency_error'] ?? false);
    }

    /**
     * @return list<string>
     */
    public function barriersPassed(): array
    {
        return array_values(array_map(
            static fn (array $hit): string => (string) $hit['name'],
            array_filter($this->barriers, static fn (array $hit): bool => (bool) ($hit['passed'] ?? false)),
        ));
    }

    public function describe(): string
    {
        $lines = [sprintf(
            '[%s] estado=%s salida=%s conexión=%s duración=%sms',
            $this->actor,
            $this->status,
            $this->exitCode ?? '-',
            $this->connectionId ?? '-',
            $this->durationMs ?? '-',
        )];

        if ($this->error !== null) {
            $lines[] = sprintf(
                '  error: %s [%s/%s] %s',
                $this->error['class'] ?? '?',
                $this->error['sql_state'] ?? '-',
                $this->error['driver_code'] ?? '-',
                $this->error['message'] ?? '',
            );
        }

        foreach ($this->barriers as $hit) {
            $lines[] = sprintf('  barrera %s: %s (%d ms)', $hit['name'], ($hit['passed'] ?? false) ? 'pasó' : 'timeout', $hit['waited_ms'] ?? 0);
        }

        if ($this->traceEntries() !== []) {
            $lines[] = sprintf(
                '  transacciones: %d BEGIN, %d COMMIT, %d ROLLBACK%s',
                $this->count('BEGIN'),
                $this->count('COMMIT'),
                $this->count('ROLLBACK'),
                $this->failedStatements() === [] ? '' : '; sentencias no completadas: '.implode(' | ', array_map(
                    static fn (string $sql): string => mb_substr($sql, 0, 120),
                    $this->failedStatements(),
                )),
            );
        }

        foreach ($this->logs as $log) {
            $lines[] = sprintf('  log %s: %s', $log['level'] ?? '?', $log['message'] ?? '');
        }

        if (trim($this->stderr) !== '') {
            $lines[] = '  stderr: '.mb_substr(trim($this->stderr), -1500);
        }

        if ($this->status === 'crashed' && trim($this->stdout) !== '') {
            $lines[] = '  stdout: '.mb_substr(trim($this->stdout), -1500);
        }

        return implode(PHP_EOL, $lines);
    }
}
