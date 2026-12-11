<?php

/*
 * Sostiene el lock de tdm_e2e durante una corrida de Playwright y aplica
 * los resets que esa corrida pide. No toma el lock dos veces: rebuild()
 * corre en la misma sesión que ya lo tiene.
 *
 * El identificador llega por argv. El token llega en gate.json, se lee y
 * se borra. No se imprime.
 *
 * Uso (dentro de app-e2e, desde backend/):
 *   php tests/E2e/bin/supervise.php <run-id>
 */

use Tests\E2e\Support\E2eEnvironment;
use Tests\E2e\Support\E2eReset;
use Tests\E2e\Support\E2eRunLock;
use Tests\E2e\Support\E2eSuiteRun;

require dirname(__DIR__, 3).'/vendor/autoload.php';

function superviseFail(string $message): never
{
    fwrite(STDERR, $message.PHP_EOL);
    exit(1);
}

$runId = $argv[1] ?? '';

try {
    $directory = E2eSuiteRun::directory(is_string($runId) ? $runId : '');
} catch (Throwable $exception) {
    superviseFail($exception->getMessage());
}

$gatePath = $directory.'/gate.json';
$gate = E2eSuiteRun::readJson($gatePath);

if ($gate === null || ($gate['runId'] ?? null) !== $runId || preg_match('/^[0-9a-f]{64}$/', (string) ($gate['token'] ?? '')) !== 1) {
    superviseFail('Salvaguarda de E2E: el arranque de esta ejecución no es válido.');
}

$token = (string) $gate['token'];
@unlink($gatePath);

try {
    $app = E2eEnvironment::bootGuardedApplication();
    $lock = E2eRunLock::acquire($app);
} catch (Throwable $exception) {
    superviseFail($exception->getMessage());
}

register_shutdown_function(static function () use ($lock): void {
    try {
        $lock->release();
    } catch (Throwable) {
        // Ya se liberó, o la sesión cayó y MariaDB suelta el lock.
    }
});

$state = [
    'runId' => $runId,
    'connectionId' => $lock->connectionId(),
    'pid' => getmypid(),
];

$busyUntil = 0;

$writeHeartbeat = static function () use ($directory, $state, &$busyUntil): void {
    E2eSuiteRun::atomicWrite($directory.'/heartbeat.json', json_encode([
        'runId' => $state['runId'],
        'connectionId' => $state['connectionId'],
        'at' => time(),
        'busyUntil' => $busyUntil,
    ], JSON_THROW_ON_ERROR));
};

$lose = static function (string $reason) use ($directory, $lock): never {
    try {
        E2eSuiteRun::atomicWrite($directory.'/lost.json', json_encode(['lost' => true, 'reason' => $reason], JSON_THROW_ON_ERROR));
    } catch (Throwable) {
        // El directorio puede haber quedado inaccesible. Igual se sale.
    }

    try {
        $lock->release();
    } catch (Throwable) {
        // La conexión ya no es dueña. MariaDB suelta el lock al cerrarla.
    }

    fwrite(STDERR, $reason.PHP_EOL);
    exit(1);
};

try {
    E2eSuiteRun::atomicWrite($directory.'/owner.json', json_encode($state, JSON_THROW_ON_ERROR));
    $writeHeartbeat();
    E2eSuiteRun::atomicWrite($directory.'/ready.json', json_encode($state, JSON_THROW_ON_ERROR));
} catch (Throwable $exception) {
    $lose($exception->getMessage());
}

fwrite(STDOUT, "supervisor listo\n");
fflush(STDOUT);

$nextHeartbeat = time() + 2;

while (true) {
    if (! $lock->owned()) {
        $lose('Salvaguarda de E2E: se perdió el lock. No hay reset.');
    }

    if (time() >= $nextHeartbeat) {
        $writeHeartbeat();
        $nextHeartbeat = time() + 2;
    }

    $commandPath = $directory.'/command.json';

    if (! is_file($commandPath)) {
        usleep(200_000);

        continue;
    }

    $claimed = $directory.'/command.claimed.json';

    if (! @rename($commandPath, $claimed)) {
        usleep(200_000);

        continue;
    }

    $command = E2eSuiteRun::readJson($claimed);
    @unlink($claimed);

    $commandId = is_array($command) ? (string) ($command['id'] ?? '') : '';
    $reply = static function (bool $ok, string $error = '') use ($directory, $commandId): void {
        E2eSuiteRun::atomicWrite($directory.'/result.json', json_encode([
            'id' => $commandId,
            'ok' => $ok,
            'error' => $error,
        ], JSON_THROW_ON_ERROR));
    };

    $authentic = is_array($command)
        && $commandId !== ''
        && ($command['runId'] ?? null) === $runId
        && hash_equals($token, (string) ($command['token'] ?? ''));

    if (! $authentic) {
        $reply(false, 'Comando rechazado.');

        continue;
    }

    $operation = (string) ($command['op'] ?? '');

    if ($operation === 'stop') {
        $reply(true);
        break;
    }

    if ($operation !== 'reset') {
        $reply(false, 'Operación desconocida.');

        continue;
    }

    if (! $lock->owned()) {
        $reply(false, 'Se perdió el lock. No se ejecuta el reset.');
        $lose('Salvaguarda de E2E: se perdió el lock. No hay reset.');
    }

    // ponytail: el heartbeat no se actualiza mientras migra. busyUntil cubre
    // ese plazo. Si migrate:fresh lo supera, la corrida siguiente puede
    // tratar este proceso como huérfano.
    $busyUntil = time() + E2eSuiteRun::BUSY_LEASE_SECONDS;
    $writeHeartbeat();

    try {
        $status = E2eReset::rebuild($app);
    } catch (Throwable $exception) {
        $busyUntil = 0;
        $writeHeartbeat();
        $reply(false, $exception->getMessage());

        if (! $lock->owned()) {
            $lose('Salvaguarda de E2E: se perdió el lock. No hay reset.');
        }

        continue;
    }

    $busyUntil = 0;
    $writeHeartbeat();

    if (! $lock->owned()) {
        $reply(false, 'Se perdió el lock durante el reset.');
        $lose('Salvaguarda de E2E: se perdió el lock. No hay reset.');
    }

    if ($status !== 0) {
        $reply(false, 'El reset no terminó.');

        continue;
    }

    $reply(true);
}

$lock->release();
@unlink($directory.'/ready.json');

exit(0);
