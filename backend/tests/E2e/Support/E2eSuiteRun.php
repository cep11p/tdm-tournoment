<?php

namespace Tests\E2e\Support;

use Illuminate\Foundation\Application;
use RuntimeException;

/**
 * Archivos de una corrida de la suite aislada.
 *
 * Cada ejecución tiene su directorio en .runtime/runs. El heartbeat y el id
 * de conexión se comparan con IS_USED_LOCK: un archivo fresco no alcanza.
 * Los mismos plazos están en frontend/e2e-isolated/support/protocol.js.
 */
final class E2eSuiteRun
{
    public const HEARTBEAT_TTL_SECONDS = 8;

    public const BUSY_LEASE_SECONDS = 300;

    public static function directory(string $runId): string
    {
        if (preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/', $runId) !== 1) {
            throw new RuntimeException('Salvaguarda de E2E: el identificador de ejecución no es válido.');
        }

        return E2eEnvironment::runtimePath().'/runs/'.$runId;
    }

    public static function atomicWrite(string $path, string $contents): void
    {
        $directory = dirname($path);

        if (! is_dir($directory) && ! mkdir($directory, 0700, true) && ! is_dir($directory)) {
            throw new RuntimeException('Salvaguarda de E2E: no se pudo crear el directorio de la ejecución.');
        }

        $tmp = $path.'.'.getmypid().'.'.bin2hex(random_bytes(4)).'.tmp';

        if (file_put_contents($tmp, $contents, LOCK_EX) === false) {
            throw new RuntimeException('Salvaguarda de E2E: no se pudo escribir el archivo temporal.');
        }

        chmod($tmp, 0644);

        if (! rename($tmp, $path)) {
            @unlink($tmp);

            throw new RuntimeException('Salvaguarda de E2E: no se pudo publicar el archivo.');
        }
    }

    /**
     * @return array<string, mixed>|null
     */
    public static function readJson(string $path): ?array
    {
        if (! is_file($path)) {
            return null;
        }

        $decoded = json_decode((string) file_get_contents($path), true);

        return is_array($decoded) ? $decoded : null;
    }

    /**
     * @param  array<string, mixed>|null  $heartbeat
     */
    public static function heartbeatLive(?array $heartbeat, ?int $now = null): bool
    {
        if ($heartbeat === null) {
            return false;
        }

        $now ??= time();
        $busyUntil = (int) ($heartbeat['busyUntil'] ?? 0);

        if ($busyUntil > $now) {
            return true;
        }

        $at = (int) ($heartbeat['at'] ?? 0);

        return $at > 0 && ($now - $at) <= self::HEARTBEAT_TTL_SECONDS;
    }

    public static function heldBy(Application $app): ?int
    {
        $row = $app['db']->connection(E2eDatabaseGuard::CONNECTION)->selectOne(
            'SELECT IS_USED_LOCK(?) AS owner',
            [E2eRunLock::NAME],
        );

        return $row->owner === null ? null : (int) $row->owner;
    }

    /**
     * La conexión que tiene el lock tiene que ser la registrada por este
     * supervisor, y el heartbeat no puede estar vencido.
     *
     * @return array{runId: string, connectionId: int}
     */
    public static function requireOwned(Application $app, string $runId): array
    {
        $directory = self::directory($runId);
        $owner = self::readJson($directory.'/owner.json');
        $heartbeat = self::readJson($directory.'/heartbeat.json');

        if ($owner === null || $heartbeat === null) {
            throw new RuntimeException('Salvaguarda de E2E: no hay un supervisor de esta ejecución. No se ejecuta el reset.');
        }

        if (($owner['runId'] ?? null) !== $runId || ($heartbeat['runId'] ?? null) !== $runId) {
            throw new RuntimeException('Salvaguarda de E2E: el supervisor no corresponde a esta ejecución. No se ejecuta el reset.');
        }

        if (! self::heartbeatLive($heartbeat)) {
            throw new RuntimeException('Salvaguarda de E2E: el supervisor está vencido. No se ejecuta el reset.');
        }

        $connectionId = (int) ($owner['connectionId'] ?? 0);
        $heldBy = self::heldBy($app);

        if ($heldBy === null || $heldBy !== $connectionId) {
            throw new RuntimeException('Salvaguarda de E2E: esta ejecución no es dueña del lock. No se ejecuta el reset.');
        }

        return ['runId' => $runId, 'connectionId' => $connectionId];
    }
}
