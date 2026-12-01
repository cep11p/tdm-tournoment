<?php

namespace Tests\Concurrency\Support;

/**
 * Nombres de locks con nombre (GET_LOCK) únicos por ejecución:
 * `tdmcc:<run>:<tipo>:<nombre>`. MariaDB admite hasta 64 caracteres; los
 * nombres largos se abrevian con un hash estable.
 */
final class LockName
{
    private const MAX_LENGTH = 64;

    public const GATE = 'gate';

    public const ARRIVED = 'arr';

    /** Identidad de la conexión principal de un actor. */
    public const IDENTITY = 'id';

    /** Identidad de la conexión de control de un actor. */
    public const CONTROL_IDENTITY = 'idc';

    public static function for(string $runId, string $kind, string $name): string
    {
        $lockName = "tdmcc:{$runId}:{$kind}:{$name}";

        if (strlen($lockName) <= self::MAX_LENGTH) {
            return $lockName;
        }

        return "tdmcc:{$runId}:{$kind}:".substr(hash('sha256', $name), 0, 24);
    }

    public static function newRunId(): string
    {
        return bin2hex(random_bytes(4));
    }
}
