<?php

namespace Tests\Concurrency\Support;

use Closure;
use Tests\Concurrency\Support\Exceptions\WaitTimeoutException;

/**
 * Sondeo de una condición con deadline explícito. No reproduce carreras por
 * tiempo: solo espera a que se cumpla un hecho observable (un lock tomado,
 * un proceso terminado) y falla con diagnóstico si no ocurre a tiempo.
 */
final class Wait
{
    private const INITIAL_INTERVAL_MS = 5;

    private const MAX_INTERVAL_MS = 50;

    /**
     * Devuelve el primer valor distinto de false y de null que retorne la
     * condición.
     *
     * @template T
     *
     * @param  Closure(): (T|false|null)  $condition
     * @param  (Closure(): string)|null  $diagnostics  Contexto adicional para el mensaje de timeout.
     * @return T
     *
     * @throws WaitTimeoutException
     */
    public static function until(
        Closure $condition,
        float $timeoutSeconds,
        string $description,
        ?Closure $diagnostics = null,
    ): mixed {
        $deadline = microtime(true) + $timeoutSeconds;
        $interval = self::INITIAL_INTERVAL_MS;

        while (true) {
            $value = $condition();

            if ($value !== false && $value !== null) {
                return $value;
            }

            if (microtime(true) >= $deadline) {
                $detail = $diagnostics !== null ? PHP_EOL.$diagnostics() : '';

                throw new WaitTimeoutException(
                    sprintf('Tiempo agotado (%.1f s) esperando: %s.%s', $timeoutSeconds, $description, $detail),
                );
            }

            usleep($interval * 1000);
            $interval = min(self::MAX_INTERVAL_MS, $interval * 2);
        }
    }
}
