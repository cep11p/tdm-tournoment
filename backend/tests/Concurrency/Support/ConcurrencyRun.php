<?php

namespace Tests\Concurrency\Support;

use Illuminate\Database\Connection;
use Illuminate\Foundation\Application;
use Tests\Concurrency\Support\Exceptions\HarnessException;
use Throwable;

/**
 * Una ejecución de la suite de concurrencia (un test): id único para los
 * locks con nombre, conexiones de control, barreras y actores lanzados.
 * Concentra el diagnóstico ante fallos y la limpieza, que ConcurrencyTestCase
 * ejecuta siempre en tearDown.
 */
final class ConcurrencyRun
{
    public readonly string $id;

    /** @var array<string, ActorProcess> */
    private array $actors = [];

    /** @var array<string, Barrier> */
    private array $barriers = [];

    /** @var list<string> */
    private array $notes = [];

    /**
     * Agrega información al informe que se guarda si el test falla.
     */
    public function note(string $note): void
    {
        $this->notes[] = $note;
    }

    public function __construct(
        private readonly Application $app,
    ) {
        $this->id = LockName::newRunId();
    }

    /**
     * Conexión de control del orquestador (barreras y diagnóstico).
     */
    public function control(): Connection
    {
        return ControlConnections::open($this->app, 'orchestrator');
    }

    /**
     * Conexión auxiliar adicional (por ejemplo, una transacción bloqueadora).
     */
    public function connection(string $name): Connection
    {
        if ($name === 'orchestrator' || $name === 'actor') {
            throw new HarnessException("El nombre de conexión {$name} está reservado.");
        }

        return ControlConnections::open($this->app, $name);
    }

    public function diagnostics(): LockDiagnostics
    {
        return new LockDiagnostics($this->control());
    }

    /**
     * Arma una barrera (toma su gate). Usar su spec() al lanzar el actor.
     */
    public function barrier(
        string $name,
        string $on = BarrierHook::ON_SQL,
        ?string $pattern = null,
        int $occurrence = 1,
        float $actorTimeout = 20.0,
    ): Barrier {
        if (isset($this->barriers[$name])) {
            throw new HarnessException("La barrera {$name} ya existe en esta ejecución.");
        }

        return $this->barriers[$name] = Barrier::arm($this->control(), $this->id, $name, $on, $pattern, $occurrence, $actorTimeout);
    }

    /**
     * Lanza un actor.
     *
     * @param  array<string, mixed>  $arguments
     * @param  list<Barrier>  $barriers
     * @param  array{lock_wait_timeout?: int, process_timeout?: float}  $options
     */
    public function actor(string $name, string $task, array $arguments = [], array $barriers = [], array $options = []): ActorProcess
    {
        if (isset($this->actors[$name])) {
            throw new HarnessException("El actor {$name} ya existe en esta ejecución.");
        }

        return $this->actors[$name] = ActorProcess::start(
            $this->id,
            $name,
            $task,
            $arguments,
            array_map(static fn (Barrier $barrier): array => $barrier->spec(), $barriers),
            $options,
            fn (ActorProcess $actor) => $this->killActorSessions($actor),
        );
    }

    /**
     * Termina (KILL CONNECTION) las sesiones de MariaDB de un actor detenido,
     * identificadas por sus locks de identidad de esta ejecución, y espera a
     * que desaparezcan. Solo afecta sesiones del usuario tdm_concurrency
     * (MariaDB no permite terminar sesiones de otros usuarios sin privilegios).
     */
    public function killActorSessions(ActorProcess $actor, float $timeoutSeconds = 10.0): void
    {
        $control = $this->control();
        $diagnostics = new LockDiagnostics($control);
        $own = ControlConnections::connectionId($control);
        $locks = [
            LockName::for($this->id, LockName::IDENTITY, $actor->name),
            LockName::for($this->id, LockName::CONTROL_IDENTITY, $actor->name),
        ];

        foreach ($locks as $lock) {
            $holder = $diagnostics->namedLockHolder($lock);

            if ($holder === null || $holder === $own) {
                continue;
            }

            try {
                $control->unprepared('KILL CONNECTION '.$holder);
            } catch (Throwable) {
                // La sesión ya terminó entre la consulta y el KILL.
            }
        }

        Wait::until(
            static fn (): bool => array_filter(
                array_map(static fn (string $lock): ?int => $diagnostics->namedLockHolder($lock), $locks),
            ) === [],
            $timeoutSeconds,
            "cierre de las sesiones del actor {$actor->name}",
            static fn (): string => $diagnostics->snapshot(),
        );
    }

    /**
     * CONNECTION_ID de la conexión principal del actor (su lock de identidad).
     */
    public function actorConnectionId(ActorProcess $actor, float $timeoutSeconds = 10.0): int
    {
        $lock = LockName::for($this->id, LockName::IDENTITY, $actor->name);
        $diagnostics = $this->diagnostics();

        return Wait::until(
            static fn (): ?int => $diagnostics->namedLockHolder($lock),
            $timeoutSeconds,
            "conexión del actor {$actor->name}",
            static fn (): string => $actor->describe(),
        );
    }

    /**
     * Espera a todos los actores lanzados.
     *
     * @return array<string, ActorResult>
     */
    public function waitAll(float $timeoutSeconds = 30.0): array
    {
        $results = [];

        foreach ($this->actors as $name => $actor) {
            $results[$name] = $actor->wait($timeoutSeconds);
        }

        return $results;
    }

    /**
     * @return array<string, ActorProcess>
     */
    public function actors(): array
    {
        return $this->actors;
    }

    /**
     * Informe para una prueba fallida: actores, barreras y locks.
     */
    public function report(): string
    {
        $lines = ["Ejecución de concurrencia {$this->id}", ...$this->notes];

        foreach ($this->actors as $actor) {
            $lines[] = $actor->describe();
        }

        foreach ($this->barriers as $barrier) {
            try {
                $lines[] = $barrier->describe();
            } catch (Throwable $exception) {
                $lines[] = "barrera {$barrier->name}: ".$exception->getMessage();
            }
        }

        try {
            $lines[] = $this->diagnostics()->snapshot();
        } catch (Throwable $exception) {
            $lines[] = 'Diagnóstico de locks no disponible: '.$exception->getMessage();
        }

        return implode(PHP_EOL, $lines);
    }

    /**
     * Detiene los actores vivos, libera barreras y locks, y cierra las
     * conexiones auxiliares. Verifica que no queden procesos huérfanos.
     *
     * @return list<string> Problemas encontrados.
     */
    public function cleanup(): array
    {
        $problems = [];

        foreach ($this->actors as $actor) {
            try {
                $actor->stop();
            } catch (Throwable $exception) {
                $problems[] = "actor {$actor->name}: ".$exception->getMessage();
            }

            if ($actor->osProcessExists()) {
                $problems[] = "actor {$actor->name}: el proceso {$actor->pid()} sigue existiendo.";
            }
        }

        foreach ($this->barriers as $barrier) {
            try {
                $barrier->release();
            } catch (Throwable $exception) {
                $problems[] = "barrera {$barrier->name}: ".$exception->getMessage();
            }
        }

        return [...$problems, ...ControlConnections::closeAll($this->app)];
    }
}
