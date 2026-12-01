<?php

namespace Tests\Concurrency\Support;

use Illuminate\Database\Connection;
use Throwable;

/**
 * Diagnóstico de locks (opcional). Ninguna prueba debe depender de él para
 * reproducir una carrera: el orden se fuerza con barreras.
 *
 *  - Con PROCESS: information_schema.INNODB_TRX e INNODB_LOCK_WAITS permiten
 *    confirmar que una sesión espera un lock de fila. InnoDB las sirve desde
 *    un caché que solo se refresca si nadie lo leyó en los últimos 100 ms:
 *    un sondeo más frecuente lo congela. Por eso estas lecturas se espacian
 *    al menos INNODB_READ_INTERVAL en todo el proceso, y los cambios se
 *    confirman con sondeo y deadline (waitUntil…), nunca con una lectura única.
 *  - Sin PROCESS: SHOW FULL PROCESSLIST muestra las sesiones del mismo
 *    usuario (todas las de la suite). Verificado en MariaDB 11.8: una espera
 *    de lock de fila aparece como Command=Execute, State=Updating, igual que
 *    una sentencia en curso; no se puede distinguir. Una espera de GET_LOCK
 *    sí aparece como State=User lock.
 *
 * Los locks con nombre (IS_USED_LOCK) se consultan sin privilegios.
 */
final class LockDiagnostics
{
    /** Separación mínima entre lecturas de INNODB_* (caché de 100 ms de InnoDB). */
    private const INNODB_READ_INTERVAL = 0.15;

    /** Última lectura de INNODB_* de este proceso (el caché es global del servidor). */
    private static float $lastInnodbRead = 0.0;

    private ?bool $processPrivilege = null;

    public function __construct(
        private readonly Connection $connection,
    ) {}

    public function hasProcessPrivilege(): bool
    {
        if ($this->processPrivilege !== null) {
            return $this->processPrivilege;
        }

        try {
            self::throttleInnodbRead();
            $this->connection->select('SELECT 1 FROM information_schema.INNODB_LOCK_WAITS LIMIT 1 '.ControlConnections::MARKER);

            return $this->processPrivilege = true;
        } catch (Throwable) {
            return $this->processPrivilege = false;
        }
    }

    /**
     * CONNECTION_ID que tiene el lock con nombre, o null si está libre.
     */
    public function namedLockHolder(string $lockName): ?int
    {
        $holder = $this->connection->selectOne(
            'SELECT IS_USED_LOCK(?) AS holder '.ControlConnections::MARKER,
            [$lockName],
        )->holder;

        return $holder === null ? null : (int) $holder;
    }

    /**
     * Transacción InnoDB de la sesión (requiere PROCESS). null si no tiene
     * transacción activa o no hay privilegio.
     *
     * @return array<string, mixed>|null
     */
    public function transaction(int $connectionId): ?array
    {
        if (! $this->hasProcessPrivilege()) {
            return null;
        }

        self::throttleInnodbRead();

        $row = $this->connection->selectOne(
            'SELECT trx_id, trx_state, trx_started, trx_wait_started, trx_rows_locked, trx_query
             FROM information_schema.INNODB_TRX WHERE trx_mysql_thread_id = ? '.ControlConnections::MARKER,
            [$connectionId],
        );

        return $row === null ? null : (array) $row;
    }

    /**
     * true/false si la sesión espera un lock de fila; null si no se puede
     * determinar (sin PROCESS).
     */
    public function isWaitingForRowLock(int $connectionId): ?bool
    {
        if (! $this->hasProcessPrivilege()) {
            return null;
        }

        return ($this->transaction($connectionId)['trx_state'] ?? null) === 'LOCK WAIT';
    }

    /**
     * Espera, con deadline, a que la sesión quede esperando un lock de fila.
     * Requiere PROCESS: comprobar antes hasProcessPrivilege().
     */
    public function waitUntilWaitingForRowLock(int $connectionId, float $timeoutSeconds = 10.0): void
    {
        Wait::until(
            fn (): bool => $this->isWaitingForRowLock($connectionId) === true,
            $timeoutSeconds,
            "espera de lock de fila de la sesión {$connectionId}",
            fn (): string => $this->snapshot(),
        );
    }

    /**
     * Sesiones visibles para el usuario (sin PROCESS: solo las propias).
     *
     * @return list<array<string, mixed>>
     */
    public function processList(): array
    {
        return array_map(
            static fn (object $row): array => (array) $row,
            $this->connection->select('SHOW FULL PROCESSLIST'),
        );
    }

    /**
     * @return array<string, mixed>|null
     */
    public function process(int $connectionId): ?array
    {
        foreach ($this->processList() as $row) {
            if ((int) ($row['Id'] ?? 0) === $connectionId) {
                return $row;
            }
        }

        return null;
    }

    /**
     * Resumen legible para el diagnóstico de una prueba fallida.
     */
    public function snapshot(): string
    {
        $lines = [];

        try {
            $lines[] = 'Sesiones (SHOW FULL PROCESSLIST):';

            foreach ($this->processList() as $row) {
                if (($row['db'] ?? null) !== ConcurrencyEnvironment::DATABASE) {
                    continue;
                }

                $lines[] = sprintf(
                    '  #%s %s %s %ss %s',
                    $row['Id'] ?? '?',
                    $row['Command'] ?? '',
                    $row['State'] ?? '',
                    $row['Time'] ?? '',
                    mb_substr((string) ($row['Info'] ?? ''), 0, 160),
                );
            }

            if (! $this->hasProcessPrivilege()) {
                $lines[] = 'Transacciones InnoDB: no disponibles (sin PROCESS).';

                return implode(PHP_EOL, $lines);
            }

            $lines[] = 'Transacciones InnoDB:';
            self::throttleInnodbRead();

            foreach ($this->connection->select(
                'SELECT trx_mysql_thread_id, trx_state, trx_started, trx_wait_started, trx_rows_locked, trx_query
                 FROM information_schema.INNODB_TRX '.ControlConnections::MARKER,
            ) as $row) {
                $lines[] = sprintf(
                    '  sesión #%s %s desde %s, filas bloqueadas %s: %s',
                    $row->trx_mysql_thread_id,
                    $row->trx_state,
                    $row->trx_started,
                    $row->trx_rows_locked,
                    mb_substr((string) $row->trx_query, 0, 160),
                );
            }

            $lines[] = 'Esperas de locks:';

            foreach ($this->connection->select(
                'SELECT r.trx_mysql_thread_id AS waiting, b.trx_mysql_thread_id AS blocking
                 FROM information_schema.INNODB_LOCK_WAITS w
                 JOIN information_schema.INNODB_TRX r ON r.trx_id = w.requesting_trx_id
                 JOIN information_schema.INNODB_TRX b ON b.trx_id = w.blocking_trx_id '.ControlConnections::MARKER,
            ) as $row) {
                $lines[] = sprintf('  sesión #%s espera a #%s', $row->waiting, $row->blocking);
            }
        } catch (Throwable $exception) {
            $lines[] = 'Diagnóstico incompleto: '.$exception->getMessage();
        }

        return implode(PHP_EOL, $lines);
    }

    /**
     * Respeta el intervalo mínimo entre lecturas de INNODB_* para que InnoDB
     * refresque su caché antes de la próxima lectura.
     */
    private static function throttleInnodbRead(): void
    {
        $elapsed = microtime(true) - self::$lastInnodbRead;

        if ($elapsed < self::INNODB_READ_INTERVAL) {
            usleep((int) ((self::INNODB_READ_INTERVAL - $elapsed) * 1_000_000));
        }

        self::$lastInnodbRead = microtime(true);
    }
}
