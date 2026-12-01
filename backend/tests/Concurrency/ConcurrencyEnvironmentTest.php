<?php

namespace Tests\Concurrency;

use Illuminate\Database\Connection;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Process\Process as SymfonyProcess;

/**
 * Validaciones del entorno de la suite de concurrencia (etapa 8B). No
 * ejercita lógica de negocio: comprueba las propiedades de MariaDB y de los
 * procesos PHP en las que se apoyarán los escenarios de concurrencia.
 */
final class ConcurrencyEnvironmentTest extends ConcurrencyTestCase
{
    #[Test]
    public function server_is_mariadb_11_8_or_newer(): void
    {
        $version = (string) $this->connection()->selectOne('SELECT VERSION() AS version')->version;

        $this->assertStringContainsStringIgnoringCase('mariadb', $version);
        $this->assertTrue(
            version_compare(strtok($version, '-'), '11.8.0', '>='),
            "Se esperaba MariaDB 11.8 o superior y el servidor es {$version}.",
        );
    }

    #[Test]
    public function isolation_level_is_repeatable_read(): void
    {
        $row = $this->connection()->selectOne(
            'SELECT @@GLOBAL.transaction_isolation AS global_level, @@SESSION.transaction_isolation AS session_level',
        );

        $this->assertSame('REPEATABLE-READ', $row->global_level);
        $this->assertSame('REPEATABLE-READ', $row->session_level);
    }

    /**
     * Supuesto de la investigación 8A: con snapshot isolation, una lectura con
     * bloqueo sobre una fila modificada después de abrir la vista consistente
     * falla con ER_CHECKREAD (1020). Si cambia, hay que revisar los escenarios.
     */
    #[Test]
    public function innodb_snapshot_isolation_is_enabled(): void
    {
        $value = (int) $this->connection()->selectOne('SELECT @@innodb_snapshot_isolation AS value')->value;

        $this->assertSame(1, $value);
    }

    #[Test]
    public function php_processes_use_independent_connections_to_the_isolated_database(): void
    {
        $parentId = (int) $this->connection()->selectOne('SELECT CONNECTION_ID() AS id')->id;

        $first = $this->probe('connection');
        $second = $this->probe('connection');

        foreach ([$first, $second] as $child) {
            $this->assertSame('tdm_concurrency', $child['current_database']);
            $this->assertStringStartsWith('tdm_concurrency@', $child['current_user_name']);
        }

        $ids = [$parentId, (int) $first['connection_id'], (int) $second['connection_id']];
        $this->assertCount(3, array_unique($ids));
    }

    #[Test]
    public function other_processes_see_only_committed_data(): void
    {
        $key = 'concurrency-probe-'.bin2hex(random_bytes(6));
        $connection = $this->connection();

        try {
            $connection->beginTransaction();
            $connection->table('cache')->insert(['key' => $key, 'value' => 'x', 'expiration' => time() + 60]);

            $this->assertSame(0, $this->probe('count-cache', $key)['count']);

            $connection->commit();

            $this->assertSame(1, $this->probe('count-cache', $key)['count']);
        } finally {
            if ($connection->transactionLevel() > 0) {
                $connection->rollBack();
            }

            $connection->table('cache')->where('key', $key)->delete();
        }
    }

    #[Test]
    public function named_locks_synchronize_independent_processes(): void
    {
        $name = 'concurrency-gate-'.bin2hex(random_bytes(6));
        $connection = $this->connection();

        $this->assertSame(1, (int) $connection->selectOne('SELECT GET_LOCK(?, 0) AS acquired', [$name])->acquired);

        try {
            $this->assertSame(0, $this->probe('try-lock', $name)['acquired']);
        } finally {
            $connection->selectOne('SELECT RELEASE_LOCK(?) AS released', [$name]);
        }

        $this->assertSame(1, $this->probe('try-lock', $name)['acquired']);
        $this->assertNull($connection->selectOne('SELECT IS_USED_LOCK(?) AS owner', [$name])->owner);
    }

    #[Test]
    public function table_allocation_stays_enabled_in_child_processes_when_the_parent_disables_it(): void
    {
        $this->assertTrue(config('tdm.table_allocation_enabled'));

        putenv('TABLE_ALLOCATION_ENABLED=false');
        $_ENV['TABLE_ALLOCATION_ENABLED'] = 'false';
        $_SERVER['TABLE_ALLOCATION_ENABLED'] = 'false';

        try {
            $child = $this->probe('table-allocation');
        } finally {
            putenv('TABLE_ALLOCATION_ENABLED=true');
            $_ENV['TABLE_ALLOCATION_ENABLED'] = 'true';
            $_SERVER['TABLE_ALLOCATION_ENABLED'] = 'true';
        }

        $this->assertTrue($child['enabled']);
        $this->assertSame('true', $child['env']);
    }

    #[Test]
    public function synchronization_tools_are_available_without_new_dependencies(): void
    {
        $this->assertTrue(extension_loaded('pcntl'), 'Falta la extensión pcntl.');
        $this->assertTrue(extension_loaded('posix'), 'Falta la extensión posix.');
        $this->assertTrue(class_exists(SymfonyProcess::class), 'Falta symfony/process.');
        $this->assertTrue(method_exists(Connection::class, 'beforeExecuting'), 'Falta Connection::beforeExecuting.');
        $this->assertTrue(DB::connection()->getDriverName() === 'mysql');
    }

    /**
     * Diagnóstico opcional: PROCESS permite observar esperas de locks en
     * information_schema.INNODB_LOCK_WAITS. Ninguna prueba debe exigirlo.
     */
    #[Test]
    public function innodb_lock_diagnostics_are_optional(): void
    {
        if (! $this->canInspectInnodbLocks()) {
            $this->markTestSkipped('El usuario no tiene PROCESS: diagnóstico de locks no disponible.');
        }

        $this->assertIsArray($this->connection()->select('SELECT * FROM information_schema.INNODB_TRX'));
    }

    /**
     * @return array<string, mixed>
     */
    private function probe(string ...$arguments): array
    {
        $result = $this->runPhpScript('probe.php', $arguments);

        $this->assertTrue($result->successful(), 'El proceso hijo falló: '.$result->errorOutput());

        return json_decode(trim($result->output()), true, flags: JSON_THROW_ON_ERROR);
    }
}
