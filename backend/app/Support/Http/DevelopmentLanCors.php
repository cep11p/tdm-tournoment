<?php

namespace App\Support\Http;

/**
 * Orígenes HTTP de LAN para el frontend de desarrollo en el puerto 5173.
 * Solo se habilitan en APP_ENV=local fuera del stack E2E.
 */
final class DevelopmentLanCors
{
    public const PATTERN = '#^http://(?:10(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}|192\.168(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){2}):5173$#';

    /**
     * @return list<string>
     */
    public static function patterns(?string $appEnv = null, mixed $e2eStack = null): array
    {
        $appEnv ??= (string) env('APP_ENV', 'production');
        $e2eStack ??= env('E2E_STACK');

        if ($appEnv !== 'local' || self::isE2eStack($e2eStack)) {
            return [];
        }

        return [self::PATTERN];
    }

    public static function matches(string $origin): bool
    {
        return preg_match(self::PATTERN, $origin) === 1;
    }

    private static function isE2eStack(mixed $e2eStack): bool
    {
        return $e2eStack === true || $e2eStack === 'true' || $e2eStack === '1' || $e2eStack === 1;
    }
}
