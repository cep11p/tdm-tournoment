<?php

namespace Tests\Concurrency;

use Illuminate\Database\Connection;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Process\ProcessResult;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Process;
use RuntimeException;
use Tests\Concurrency\Support\ActorResult;
use Tests\Concurrency\Support\ConcurrencyDatabaseGuard;
use Tests\Concurrency\Support\ConcurrencyEnvironment;
use Tests\Concurrency\Support\ConcurrencyRun;
use Tests\Concurrency\Support\Fixtures\ConcurrencyFixtures;
use Tests\Concurrency\Support\Invariants\InvariantReport;
use Tests\Concurrency\Support\Invariants\TableAllocationInvariants;

/**
 * Base de la suite de concurrencia en MariaDB (TABLES-3).
 *
 * A diferencia de Tests\TestCase, no usa RefreshDatabase: los datos se
 * confirman de verdad para que otros procesos PHP los vean y cada Action
 * abra su propia transacción de nivel 1 (con locks y reintentos reales).
 * La limpieza es explícita (truncateAllTables), siempre detrás de la
 * salvaguarda.
 */
abstract class ConcurrencyTestCase extends BaseTestCase
{
    private ?ConcurrencyRun $concurrencyRun = null;

    private ?ConcurrencyFixtures $concurrencyFixtures = null;

    protected function setUp(): void
    {
        ConcurrencyEnvironment::apply();

        parent::setUp();
    }

    /**
     * La salvaguarda se ejecuta apenas existe la aplicación y antes de los
     * `setUp<Trait>` de Laravel, que pueden limpiar datos.
     *
     * @return array<class-string, class-string>
     */
    protected function setUpTraits()
    {
        ConcurrencyDatabaseGuard::ensureSafe($this->app);
        $this->ensureSchemaIsMigrated();

        return parent::setUpTraits();
    }

    /**
     * Si el test no pasó, guarda el informe de la ejecución (actores,
     * barreras, locks) antes de limpiar. La limpieza se ejecuta siempre; si
     * deja procesos o locks pendientes, el test falla.
     */
    protected function tearDown(): void
    {
        $run = $this->concurrencyRun;
        $this->concurrencyRun = null;
        $this->concurrencyFixtures = null;
        $problems = [];

        if ($run !== null) {
            if (! $this->status()->isSuccess() && ! $this->status()->isSkipped() && ! $this->status()->isIncomplete()) {
                $this->writeFailureReport($run);
            }

            $problems = $run->cleanup();
        }

        $this->app['db']->disconnect(ConcurrencyDatabaseGuard::CONNECTION);

        parent::tearDown();

        if ($problems !== []) {
            throw new RuntimeException('Limpieza de concurrencia incompleta:'.PHP_EOL.implode(PHP_EOL, $problems));
        }
    }

    /**
     * Ejecución de concurrencia del test (id único, barreras, actores).
     */
    protected function concurrency(): ConcurrencyRun
    {
        return $this->concurrencyRun ??= new ConcurrencyRun($this->app);
    }

    /**
     * Con CONCURRENCY_VERBOSE=1, escribe un detalle de la ejecución en stderr
     * (evidencia de lo ocurrido en pruebas que pasan).
     */
    protected function trace(string $message): void
    {
        if (getenv('CONCURRENCY_VERBOSE') === '1') {
            fwrite(STDERR, PHP_EOL.'['.$this->name().'] '.$message.PHP_EOL);
        }
    }

    protected function fixtures(): ConcurrencyFixtures
    {
        return $this->concurrencyFixtures ??= new ConcurrencyFixtures($this->app, $this->concurrency()->id);
    }

    protected function invariants(): TableAllocationInvariants
    {
        return new TableAllocationInvariants($this->app);
    }

    /**
     * Verifica INV1–INV9. Con $fixpoint ejecuta INV5, que reconcilia y puede
     * modificar el estado (después de registrar lo observado).
     *
     * @param  array<string, ActorResult>  $results
     * @param  array<string, list<int|string>>  $expectedErrors
     * @param  list<int>  $allowedPlayerConflicts
     */
    protected function assertTableAllocationInvariants(
        int $tournamentId,
        array $results = [],
        array $expectedErrors = [],
        array $allowedPlayerConflicts = [],
        bool $fixpoint = true,
    ): InvariantReport {
        $report = $this->invariants()->verify($tournamentId, $results, $expectedErrors, $allowedPlayerConflicts, $fixpoint);

        $this->assertTrue($report->isClean(), $report->describe());

        return $report;
    }

    private function writeFailureReport(ConcurrencyRun $run): void
    {
        try {
            $directory = storage_path('logs/concurrency');

            if (! is_dir($directory)) {
                mkdir($directory, 0775, true);
            }

            $path = sprintf('%s/%s-%s.log', $directory, date('Ymd-His'), $run->id);
            file_put_contents($path, static::class.'::'.$this->name().PHP_EOL.$run->report().PHP_EOL);
            fwrite(STDERR, PHP_EOL."Informe de concurrencia: {$path}".PHP_EOL);
        } catch (\Throwable $exception) {
            fwrite(STDERR, PHP_EOL.'No se pudo guardar el informe de concurrencia: '.$exception->getMessage().PHP_EOL);
        }
    }

    protected function connection(): Connection
    {
        return DB::connection(ConcurrencyDatabaseGuard::CONNECTION);
    }

    /**
     * Vacía todas las tablas de tdm_concurrency salvo `migrations`.
     */
    protected function truncateAllTables(): void
    {
        ConcurrencyDatabaseGuard::ensureSafe($this->app);

        $connection = $this->connection();

        $tables = array_map(
            static fn (object $row): string => (string) $row->name,
            $connection->select(
                'SELECT TABLE_NAME AS name FROM information_schema.TABLES
                 WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = ? AND TABLE_NAME <> ?',
                [ConcurrencyEnvironment::DATABASE, 'BASE TABLE', 'migrations'],
            ),
        );

        $connection->statement('SET FOREIGN_KEY_CHECKS=0');

        try {
            foreach ($tables as $table) {
                $connection->statement('TRUNCATE TABLE `'.ConcurrencyEnvironment::DATABASE.'`.`'.str_replace('`', '', $table).'`');
            }
        } finally {
            $connection->statement('SET FOREIGN_KEY_CHECKS=1');
        }
    }

    /**
     * Diagnóstico opcional: true si el usuario tiene PROCESS y puede leer
     * information_schema.INNODB_LOCK_WAITS. Las pruebas no deben depender de él.
     */
    protected function canInspectInnodbLocks(): bool
    {
        try {
            $this->connection()->select('SELECT 1 FROM information_schema.INNODB_LOCK_WAITS LIMIT 1');

            return true;
        } catch (\Throwable) {
            return false;
        }
    }

    /**
     * Ejecuta tests/Concurrency/bin/<script> en un proceso PHP independiente,
     * con su propia conexión a la base.
     *
     * @param  list<string>  $arguments
     */
    protected function runPhpScript(string $script, array $arguments = [], int $timeoutSeconds = 30): ProcessResult
    {
        return Process::path(base_path())
            ->timeout($timeoutSeconds)
            ->run([PHP_BINARY, base_path('tests/Concurrency/bin/'.$script), ...$arguments]);
    }

    private function ensureSchemaIsMigrated(): void
    {
        $migrator = $this->app->make('migrator');

        if (! $migrator->repositoryExists()) {
            throw new RuntimeException('tdm_concurrency no tiene esquema. Ejecutá: php tests/Concurrency/bin/migrate-fresh.php');
        }

        $files = $migrator->getMigrationFiles([database_path('migrations'), ...$migrator->paths()]);
        $pending = array_diff(array_keys($files), $migrator->getRepository()->getRan());

        if ($pending !== []) {
            throw new RuntimeException('tdm_concurrency tiene migraciones pendientes ('.count($pending).'). Ejecutá: php tests/Concurrency/bin/migrate-fresh.php');
        }
    }
}
