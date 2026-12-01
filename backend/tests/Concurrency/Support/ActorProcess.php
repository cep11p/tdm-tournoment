<?php

namespace Tests\Concurrency\Support;

use Closure;
use Symfony\Component\Process\Exception\ProcessTimedOutException;
use Symfony\Component\Process\Process;
use Tests\Concurrency\Support\Exceptions\WaitTimeoutException;

/**
 * Actor en ejecución: un proceso PHP independiente (bin/actor.php) lanzado
 * con Symfony Process, sin shell intermedio. Tiene timeout propio de proceso
 * y se detiene con SIGTERM y, si no termina, SIGKILL.
 *
 * Matar el proceso no basta: si su sesión de MariaDB estaba bloqueada (en
 * GET_LOCK o en una espera de lock de fila), el servidor no detecta el
 * cierre del socket hasta que termina la espera y la sesión conserva sus
 * locks. Por eso, al detener un actor se invoca $onKilled, que termina sus
 * sesiones (ConcurrencyRun::killActorSessions).
 */
final class ActorProcess
{
    public const DEFAULT_PROCESS_TIMEOUT = 60.0;

    private ?ActorResult $result = null;

    /**
     * @param  (Closure(self): void)|null  $onKilled
     */
    private function __construct(
        public readonly string $runId,
        public readonly string $name,
        private readonly Process $process,
        private readonly ?int $startedPid,
        private readonly ?Closure $onKilled,
    ) {}

    /**
     * @param  array<string, mixed>  $arguments  Argumentos de la tarea.
     * @param  list<array<string, mixed>>  $barriers  Barrier::spec() de cada barrera.
     * @param  array{lock_wait_timeout?: int, process_timeout?: float}  $options
     * @param  (Closure(self): void)|null  $onKilled  Se invoca al detener el actor.
     */
    public static function start(
        string $runId,
        string $name,
        string $task,
        array $arguments = [],
        array $barriers = [],
        array $options = [],
        ?Closure $onKilled = null,
    ): self {
        $spec = [
            'run_id' => $runId,
            'actor' => $name,
            'task' => $task,
            'arguments' => $arguments,
            'barriers' => $barriers,
            'lock_wait_timeout' => $options['lock_wait_timeout'] ?? ActorRuntime::DEFAULT_LOCK_WAIT_TIMEOUT,
        ];

        $process = new Process(
            [PHP_BINARY, base_path('tests/Concurrency/bin/actor.php'), base64_encode(json_encode($spec, JSON_THROW_ON_ERROR))],
            base_path(),
            null,
            null,
            $options['process_timeout'] ?? self::DEFAULT_PROCESS_TIMEOUT,
        );
        $process->start();

        return new self($runId, $name, $process, $process->getPid(), $onKilled);
    }

    /**
     * PID del proceso, conservado aunque ya haya terminado.
     */
    public function pid(): ?int
    {
        return $this->startedPid;
    }

    public function isRunning(): bool
    {
        return $this->process->isRunning();
    }

    /**
     * Espera a que el actor termine. Si no termina dentro de $timeoutSeconds
     * (o de su timeout de proceso), lo detiene y lanza WaitTimeoutException
     * con su salida.
     */
    public function wait(float $timeoutSeconds = 30.0): ActorResult
    {
        if ($this->result !== null) {
            return $this->result;
        }

        try {
            Wait::until(
                function (): bool {
                    $this->process->checkTimeout();

                    return ! $this->process->isRunning();
                },
                $timeoutSeconds,
                "fin del actor {$this->name}",
            );
        } catch (WaitTimeoutException|ProcessTimedOutException $exception) {
            // Symfony ya detiene el proceso al vencer su timeout; en ambos
            // casos lo terminó el harness.
            $this->stop();
            $this->result = ActorResult::fromProcess($this->name, $this->process, 'killed');

            if ($this->onKilled !== null) {
                ($this->onKilled)($this);
            }

            throw new WaitTimeoutException(
                $exception->getMessage().PHP_EOL.'El actor fue detenido.'.PHP_EOL.$this->result?->describe(),
                previous: $exception,
            );
        }

        return $this->result = ActorResult::fromProcess($this->name, $this->process);
    }

    /**
     * Detiene el actor si sigue vivo: SIGTERM y, tras $graceSeconds, SIGKILL.
     */
    public function stop(float $graceSeconds = 1.0): void
    {
        if ($this->process->isRunning()) {
            $this->process->stop($graceSeconds, SIGKILL);
            $this->result = ActorResult::fromProcess($this->name, $this->process, 'killed');

            if ($this->onKilled !== null) {
                ($this->onKilled)($this);
            }

            return;
        }

        if ($this->result === null && $this->process->isStarted()) {
            $this->result = ActorResult::fromProcess($this->name, $this->process);
        }
    }

    /**
     * true si el proceso del sistema operativo todavía existe.
     */
    public function osProcessExists(): bool
    {
        return $this->startedPid !== null && posix_kill($this->startedPid, 0);
    }

    public function result(): ?ActorResult
    {
        return $this->result;
    }

    public function describe(): string
    {
        if ($this->result !== null) {
            return $this->result->describe();
        }

        return sprintf(
            '[%s] en ejecución=%s pid=%s%s  stdout: %s%s  stderr: %s',
            $this->name,
            $this->isRunning() ? 'sí' : 'no',
            $this->pid() ?? '-',
            PHP_EOL,
            mb_substr(trim($this->process->getOutput()), -800),
            PHP_EOL,
            mb_substr(trim($this->process->getErrorOutput()), -800),
        );
    }
}
