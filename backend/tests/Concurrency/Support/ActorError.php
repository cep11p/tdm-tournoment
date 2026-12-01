<?php

namespace Tests\Concurrency\Support;

use Illuminate\Database\ConcurrencyErrorDetector;
use Illuminate\Database\QueryException;
use PDOException;
use Throwable;

/**
 * Descripción serializable de la excepción con la que terminó la tarea de
 * un actor: clase, mensaje, SQLSTATE, código de MariaDB y si Laravel la
 * considera un error de concurrencia (reintentable).
 */
final class ActorError
{
    /**
     * @return array{class: string, message: string, sql_state: string|null, driver_code: int|null, concurrency_error: bool, chain: list<string>}
     */
    public static function describe(Throwable $exception): array
    {
        $sqlState = null;
        $driverCode = null;
        $chain = [];

        for ($current = $exception; $current !== null; $current = $current->getPrevious()) {
            $chain[] = $current::class;

            $errorInfo = match (true) {
                $current instanceof QueryException, $current instanceof PDOException => $current->errorInfo,
                default => null,
            };

            if ($sqlState === null && is_array($errorInfo) && isset($errorInfo[0])) {
                $sqlState = (string) $errorInfo[0];
                $driverCode = isset($errorInfo[1]) ? (int) $errorInfo[1] : null;
            }
        }

        return [
            'class' => $exception::class,
            'message' => mb_substr($exception->getMessage(), 0, 2000),
            'sql_state' => $sqlState,
            'driver_code' => $driverCode,
            'concurrency_error' => (new ConcurrencyErrorDetector)->causedByConcurrencyError($exception),
            'chain' => $chain,
        ];
    }
}
