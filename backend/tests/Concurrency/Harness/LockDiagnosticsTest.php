<?php

namespace Tests\Concurrency\Harness;

use Illuminate\Database\Connection;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\Test;
use ReflectionProperty;
use Tests\Concurrency\ConcurrencyTestCase;
use Tests\Concurrency\Harness\Concerns\UsesScratchRows;
use Tests\Concurrency\Support\ActorProcess;
use Tests\Concurrency\Support\ControlConnections;
use Tests\Concurrency\Support\LockDiagnostics;
use Tests\Concurrency\Support\Wait;

/**
 * Prueba del harness (8C.3), no de TABLES-3: diagnóstico opcional de
 * esperas de locks.
 *
 * Resultado de la investigación en MariaDB 11.8: sin PROCESS, SHOW
 * PROCESSLIST muestra las sesiones del mismo usuario, pero una sesión
 * esperando un lock de fila aparece igual que una sentencia en curso
 * (Command=Execute, State=Updating); no hay indicador de espera. Solo
 * INNODB_TRX (trx_state = LOCK WAIT), que requiere PROCESS, la distingue.
 * Una espera de GET_LOCK sí se distingue sin privilegios (State=User lock).
 */
#[Group('harness')]
final class LockDiagnosticsTest extends ConcurrencyTestCase
{
    use UsesScratchRows;

    #[Test]
    public function process_privilege_detects_a_row_lock_wait(): void
    {
        $diagnostics = $this->concurrency()->diagnostics();

        if (! $diagnostics->hasProcessPrivilege()) {
            $this->markTestSkipped('El usuario no tiene PROCESS: diagnóstico opcional no disponible.');
        }

        [$actor, $blocker] = $this->actorWaitingOnBlockedRow('waiter');
        $connectionId = $this->concurrency()->actorConnectionId($actor);

        $diagnostics->waitUntilWaitingForRowLock($connectionId);

        $this->assertTrue($diagnostics->isWaitingForRowLock($connectionId));
        $this->assertSame('LOCK WAIT', $diagnostics->transaction($connectionId)['trx_state']);
        $this->assertFalse($diagnostics->isWaitingForRowLock(ControlConnections::connectionId($blocker)));
        $this->assertStringContainsString("sesión #{$connectionId} espera a #", $diagnostics->snapshot());

        $blocker->rollBack();
        $result = $actor->wait();

        $this->assertTrue($result->ok(), $result->describe());

        // INNODB_TRX se lee de un caché que InnoDB refresca cada 100 ms: la
        // condición se sondea con deadline, no se lee una sola vez.
        Wait::until(
            static fn (): bool => $diagnostics->isWaitingForRowLock($connectionId) === false,
            5.0,
            'fin de la espera de lock en INNODB_TRX',
        );
        $this->assertFalse($diagnostics->isWaitingForRowLock($connectionId));
    }

    #[Test]
    public function processlist_shows_own_sessions_but_not_row_lock_waits(): void
    {
        $diagnostics = $this->concurrency()->diagnostics();

        if (! $diagnostics->hasProcessPrivilege()) {
            $this->markTestSkipped('Sin PROCESS no se puede confirmar la espera para comparar con PROCESSLIST.');
        }

        [$actor, $blocker] = $this->actorWaitingOnBlockedRow('observed');
        $connectionId = $this->concurrency()->actorConnectionId($actor);
        $diagnostics->waitUntilWaitingForRowLock($connectionId);

        $process = $diagnostics->process($connectionId);

        $this->assertNotNull($process, 'La sesión del actor debe verse en PROCESSLIST.');
        $this->assertSame('tdm_concurrency', $process['User']);
        $this->assertSame('Execute', $process['Command']);
        $this->assertSame('Updating', $process['State'], 'Mismo estado que un UPDATE que avanza: no indica espera de lock.');
        $this->assertStringContainsString('UPDATE cache', (string) $process['Info']);

        $blocker->rollBack();
        $this->assertTrue($actor->wait()->ok());
    }

    #[Test]
    public function processlist_distinguishes_named_lock_waits_without_privileges(): void
    {
        $barrier = $this->concurrency()->barrier('paused', pattern: '/paused-step/');
        $actor = $this->sqlActor('paused', [['sql' => "SELECT 'paused-step' AS step"]], [$barrier]);
        $barrier->waitUntilArrived();

        $diagnostics = $this->concurrency()->diagnostics();
        $process = $diagnostics->process((int) $barrier->arrivedHolder());

        $this->assertNotNull($process);
        $this->assertSame('User lock', $process['State']);
        $this->assertStringContainsString('GET_LOCK', (string) $process['Info']);

        $barrier->release();
        $this->assertTrue($actor->wait()->ok());
    }

    #[Test]
    public function named_lock_identity_matches_the_actor_reported_connection(): void
    {
        $barrier = $this->concurrency()->barrier('identity', pattern: '/identity-step/');
        $actor = $this->sqlActor('identity', [['sql' => "SELECT 'identity-step' AS step"]], [$barrier]);
        $barrier->waitUntilArrived();

        $connectionId = $this->concurrency()->actorConnectionId($actor);
        $barrier->release();
        $result = $actor->wait();

        $this->assertTrue($result->ok(), $result->describe());
        $this->assertSame($result->connectionId, $connectionId);
        $this->assertNotSame($connectionId, $barrier->arrivedHolder() ?? $result->connectionId + 1);
    }

    #[Test]
    public function diagnostics_degrade_without_process_privilege(): void
    {
        $diagnostics = new LockDiagnostics($this->concurrency()->control());
        (new ReflectionProperty(LockDiagnostics::class, 'processPrivilege'))->setValue($diagnostics, false);

        $ownId = ControlConnections::connectionId($this->concurrency()->control());

        $this->assertNull($diagnostics->isWaitingForRowLock($ownId));
        $this->assertNull($diagnostics->transaction($ownId));
        $this->assertNotNull($diagnostics->process($ownId), 'PROCESSLIST muestra las sesiones propias sin privilegios.');
        $this->assertStringContainsString('no disponibles (sin PROCESS)', $diagnostics->snapshot());
    }

    /**
     * Una conexión auxiliar bloquea una fila (SELECT … FOR UPDATE en una
     * transacción abierta) y un actor intenta actualizarla.
     *
     * @return array{ActorProcess, Connection}
     */
    private function actorWaitingOnBlockedRow(string $name): array
    {
        $key = $this->scratchKey($name);
        $this->insertScratch($key, 'original');

        $blocker = $this->concurrency()->connection('blocker');
        $blocker->beginTransaction();
        $blocker->select('SELECT `key` FROM cache WHERE `key` = ? FOR UPDATE', [$key]);

        $actor = $this->sqlActor($name, [
            ['sql' => 'UPDATE cache SET value = ? WHERE `key` = ?', 'bindings' => ['actor', $key], 'mode' => 'affecting'],
        ]);

        return [$actor, $blocker];
    }
}
