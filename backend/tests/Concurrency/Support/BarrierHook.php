<?php

namespace Tests\Concurrency\Support;

use Illuminate\Database\Connection;
use Illuminate\Database\Events\TransactionCommitted;
use Illuminate\Database\Events\TransactionCommitting;
use Illuminate\Foundation\Application;
use Tests\Concurrency\Support\Exceptions\BarrierTimeoutException;
use Tests\Concurrency\Support\Exceptions\HarnessException;

/**
 * Lado actor de una barrera (ver Barrier). Detiene al actor en un punto
 * exacto de su ejecución, dentro de su transacción y con sus locks tomados:
 *
 *  - `sql`: antes de ejecutar la N-ésima sentencia de la conexión principal
 *    que coincide con `pattern` (Connection::beforeExecuting);
 *  - `committing`: justo antes del N-ésimo COMMIT de nivel 1 (TransactionCommitting);
 *  - `committed`: después del N-ésimo COMMIT (TransactionCommitted). Dentro de
 *    DB::transaction(), Laravel ejecuta los callbacks afterCommit (por ejemplo
 *    la reconciliación de mesas) ANTES de este evento: para detenerse entre
 *    el commit y esos callbacks, usar un patrón SQL de la primera sentencia
 *    del callback.
 *
 * Al llegar, toma el lock «arrived» y espera el lock «gate» que tiene el
 * orquestador, ambos en la conexión de control (nunca en la principal). Si
 * el gate no se libera dentro de `timeout`, lanza BarrierTimeoutException:
 * la transacción del actor se revierte. Cada barrera se dispara una sola vez.
 * Las sentencias con ControlConnections::MARKER nunca se interceptan.
 */
final class BarrierHook
{
    public const ON_SQL = 'sql';

    public const ON_COMMITTING = 'committing';

    public const ON_COMMITTED = 'committed';

    private int $matches = 0;

    private bool $fired = false;

    /** @var array<string, mixed>|null */
    private ?array $hit = null;

    private function __construct(
        private readonly string $runId,
        private readonly string $name,
        private readonly string $on,
        private readonly ?string $pattern,
        private readonly int $occurrence,
        private readonly float $timeout,
        private readonly Connection $control,
    ) {}

    /**
     * Instala las barreras en la conexión principal del actor.
     *
     * @param  list<array<string, mixed>>  $specs  Ver Barrier::spec().
     * @return list<self>
     */
    public static function install(
        Application $app,
        Connection $main,
        Connection $control,
        string $runId,
        array $specs,
    ): array {
        $hooks = array_map(static fn (array $spec): self => self::fromSpec($spec, $runId, $control), $specs);

        if ($hooks === []) {
            return [];
        }

        $main->beforeExecuting(static function (string $sql) use ($hooks): void {
            foreach ($hooks as $hook) {
                $hook->onSql($sql);
            }
        });

        $mainName = $main->getName();
        $events = $app['events'];

        $events->listen(TransactionCommitting::class, static function (TransactionCommitting $event) use ($hooks, $mainName): void {
            if ($event->connectionName === $mainName) {
                foreach ($hooks as $hook) {
                    $hook->onEvent(self::ON_COMMITTING);
                }
            }
        });

        $events->listen(TransactionCommitted::class, static function (TransactionCommitted $event) use ($hooks, $mainName): void {
            if ($event->connectionName === $mainName) {
                foreach ($hooks as $hook) {
                    $hook->onEvent(self::ON_COMMITTED);
                }
            }
        });

        return $hooks;
    }

    /**
     * @return array<string, mixed>|null Datos del paso por la barrera, o null si no se disparó.
     */
    public function hit(): ?array
    {
        return $this->hit;
    }

    public function name(): string
    {
        return $this->name;
    }

    private function onSql(string $sql): void
    {
        if ($this->fired || $this->on !== self::ON_SQL || str_contains($sql, ControlConnections::MARKER)) {
            return;
        }

        if (preg_match((string) $this->pattern, $sql) !== 1) {
            return;
        }

        if (++$this->matches < $this->occurrence) {
            return;
        }

        $this->pause(mb_substr($sql, 0, 300));
    }

    private function onEvent(string $event): void
    {
        if ($this->fired || $this->on !== $event) {
            return;
        }

        if (++$this->matches < $this->occurrence) {
            return;
        }

        $this->pause("{$event} #{$this->matches}");
    }

    private function pause(string $detail): void
    {
        $this->fired = true;
        $arrived = LockName::for($this->runId, LockName::ARRIVED, $this->name);
        $gate = LockName::for($this->runId, LockName::GATE, $this->name);
        $start = microtime(true);

        if ((int) $this->lock($arrived, 0) !== 1) {
            throw new HarnessException("Barrera {$this->name}: no se pudo señalar la llegada (lock {$arrived} ocupado).");
        }

        try {
            $passed = (int) $this->lock($gate, $this->timeout) === 1;
        } finally {
            $this->control->selectOne('SELECT RELEASE_LOCK(?) AS released '.ControlConnections::MARKER, [$gate]);
            $this->control->selectOne('SELECT RELEASE_LOCK(?) AS released '.ControlConnections::MARKER, [$arrived]);
        }

        $end = microtime(true);

        $this->hit = [
            'name' => $this->name,
            'on' => $this->on,
            'detail' => $detail,
            'waited_ms' => (int) round(($end - $start) * 1000),
            'passed' => $passed,
            'arrived_at' => $start,
            'left_at' => $end,
        ];

        if (! $passed) {
            throw new BarrierTimeoutException(sprintf(
                'Barrera %s: el orquestador no liberó el gate en %.1f s (%s).',
                $this->name,
                $this->timeout,
                $detail,
            ));
        }
    }

    private function lock(string $name, float $timeout): mixed
    {
        return $this->control->selectOne(
            'SELECT GET_LOCK(?, ?) AS acquired '.ControlConnections::MARKER,
            [$name, $timeout],
        )->acquired;
    }

    /**
     * @param  array<string, mixed>  $spec
     */
    private static function fromSpec(array $spec, string $runId, Connection $control): self
    {
        $name = (string) ($spec['name'] ?? '');
        $on = (string) ($spec['on'] ?? self::ON_SQL);
        $pattern = isset($spec['pattern']) ? (string) $spec['pattern'] : null;

        if ($name === '' || ! in_array($on, [self::ON_SQL, self::ON_COMMITTING, self::ON_COMMITTED], true)) {
            throw new HarnessException('Especificación de barrera inválida: '.json_encode($spec));
        }

        if ($on === self::ON_SQL && ($pattern === null || @preg_match($pattern, '') === false)) {
            throw new HarnessException("Barrera {$name}: patrón SQL inválido.");
        }

        return new self(
            $runId,
            $name,
            $on,
            $pattern,
            max(1, (int) ($spec['occurrence'] ?? 1)),
            (float) ($spec['timeout'] ?? 20.0),
            $control,
        );
    }
}
