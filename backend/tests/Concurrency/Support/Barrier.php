<?php

namespace Tests\Concurrency\Support;

use Illuminate\Database\Connection;
use Tests\Concurrency\Support\Exceptions\HarnessException;

/**
 * Barrera determinista entre el orquestador y un actor, con locks con nombre
 * de MariaDB (GET_LOCK) en conexiones de control, independientes de las
 * transacciones probadas:
 *
 *  1. arm(): el orquestador toma el lock «gate» (antes de lanzar el actor).
 *  2. El actor llega al punto indicado (BarrierHook), toma «arrived» y se
 *     bloquea esperando «gate», con su transacción y sus locks intactos.
 *  3. waitUntilArrived(): el orquestador sondea IS_USED_LOCK(«arrived»).
 *  4. release(): el orquestador libera «gate»; el actor continúa y suelta
 *     ambos locks (waitUntilPassed()).
 *
 * No hay esperas por tiempo: cada paso espera un hecho observable, con
 * deadline. Los nombres incluyen el id de ejecución.
 */
final class Barrier
{
    private bool $released = false;

    private function __construct(
        private readonly Connection $control,
        private readonly string $runId,
        public readonly string $name,
        private readonly string $on,
        private readonly ?string $pattern,
        private readonly int $occurrence,
        private readonly float $actorTimeout,
    ) {}

    /**
     * Crea la barrera y toma el gate. Debe armarse antes de lanzar el actor.
     *
     * @param  string  $on  BarrierHook::ON_SQL, ON_COMMITTING u ON_COMMITTED.
     * @param  string|null  $pattern  Regex sobre la SQL (solo para ON_SQL).
     * @param  float  $actorTimeout  Cuánto espera el actor el gate antes de abortar.
     */
    public static function arm(
        Connection $control,
        string $runId,
        string $name,
        string $on = BarrierHook::ON_SQL,
        ?string $pattern = null,
        int $occurrence = 1,
        float $actorTimeout = 20.0,
    ): self {
        $barrier = new self($control, $runId, $name, $on, $pattern, $occurrence, $actorTimeout);
        $gate = $barrier->gateLock();

        $acquired = $control->selectOne('SELECT GET_LOCK(?, 0) AS acquired '.ControlConnections::MARKER, [$gate])->acquired;

        if ((int) $acquired !== 1) {
            throw new HarnessException("Barrera {$name}: el gate {$gate} ya está tomado.");
        }

        return $barrier;
    }

    /**
     * Especificación para el actor (ActorProcess::start).
     *
     * @return array{name: string, on: string, pattern: string|null, occurrence: int, timeout: float}
     */
    public function spec(): array
    {
        return [
            'name' => $this->name,
            'on' => $this->on,
            'pattern' => $this->pattern,
            'occurrence' => $this->occurrence,
            'timeout' => $this->actorTimeout,
        ];
    }

    public function hasArrived(): bool
    {
        return $this->arrivedHolder() !== null;
    }

    /**
     * CONNECTION_ID de la conexión de control del actor detenido, o null.
     */
    public function arrivedHolder(): ?int
    {
        $holder = $this->control->selectOne(
            'SELECT IS_USED_LOCK(?) AS holder '.ControlConnections::MARKER,
            [$this->arrivedLock()],
        )->holder;

        return $holder === null ? null : (int) $holder;
    }

    /**
     * @param  (\Closure(): string)|null  $diagnostics
     */
    public function waitUntilArrived(float $timeoutSeconds = 10.0, ?\Closure $diagnostics = null): void
    {
        Wait::until(
            fn (): bool => $this->hasArrived(),
            $timeoutSeconds,
            "llegada de un actor a la barrera {$this->name}",
            $diagnostics,
        );
    }

    /**
     * Libera el gate. Idempotente.
     */
    public function release(): void
    {
        if ($this->released) {
            return;
        }

        $this->control->selectOne('SELECT RELEASE_LOCK(?) AS released '.ControlConnections::MARKER, [$this->gateLock()]);
        $this->released = true;
    }

    /**
     * Después de release(): espera a que el actor haya pasado la barrera.
     */
    public function waitUntilPassed(float $timeoutSeconds = 10.0): void
    {
        Wait::until(
            fn (): bool => ! $this->hasArrived(),
            $timeoutSeconds,
            "paso de un actor por la barrera {$this->name}",
        );
    }

    public function isReleased(): bool
    {
        return $this->released;
    }

    public function gateLock(): string
    {
        return LockName::for($this->runId, LockName::GATE, $this->name);
    }

    public function arrivedLock(): string
    {
        return LockName::for($this->runId, LockName::ARRIVED, $this->name);
    }

    public function describe(): string
    {
        return sprintf(
            'barrera %s (%s%s): gate %s, actor detenido: %s',
            $this->name,
            $this->on,
            $this->pattern !== null ? ' '.$this->pattern : '',
            $this->released ? 'liberado' : 'tomado',
            $this->arrivedHolder() ?? 'no',
        );
    }
}
