<?php

namespace Tests\E2e;

use Dotenv\Dotenv;
use FilesystemIterator;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Bootstrap\HandleExceptions;
use Illuminate\Support\Facades\Facade;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;
use RecursiveDirectoryIterator;
use RecursiveIteratorIterator;
use RuntimeException;
use Symfony\Component\Process\Process;
use Tests\E2e\Support\E2eDatabaseGuard;
use Tests\E2e\Support\E2eEnvironment;
use Tests\E2e\Support\E2eReset;
use Tests\E2e\Support\E2eStackGuard;

/**
 * Comprueba la base aislada, la salvaguarda y el reset. No entra en la suite
 * habitual: la ejecuta phpunit.e2e.xml.
 */
final class E2eIsolationTest extends TestCase
{
    private Application $app;

    protected function setUp(): void
    {
        parent::setUp();

        $this->app = E2eEnvironment::bootGuardedApplication();
    }

    protected function tearDown(): void
    {
        $this->app['db']->disconnect(E2eDatabaseGuard::CONNECTION);
        $this->app->flush();
        Facade::clearResolvedInstances();
        Facade::setFacadeApplication(null);
        // PHPUnit 12 exige el test al reponer su manejador de errores.
        HandleExceptions::flushState($this);

        parent::tearDown();
    }

    #[Test]
    public function the_booted_process_uses_the_e2e_database_and_its_own_key(): void
    {
        $process = $this->runScript('tests/E2e/bin/identify.php', 60);

        $this->assertSame(0, $process->getExitCode(), $process->getErrorOutput());

        $output = $process->getOutput();
        $this->assertStringContainsString('Identidad E2E: ok', $output);
        $this->assertStringContainsString('Base efectiva: tdm_e2e', $output);
        $this->assertStringContainsString('Usuario efectivo: tdm_e2e@', $output);
        $this->assertStringContainsString('APP_KEY: propia de E2E', $output);
        $this->assertStringContainsString('Caché: database', $output);
        $this->assertStringContainsString('Motor de mesas: desactivado', $output);
        $this->assertStringContainsString('Issuer: '.E2eEnvironment::KEYCLOAK_ISSUER, $output);
        $this->assertStringNotContainsString('base64:', $output);
        $this->assertStringNotContainsString('E2E_DB_PASSWORD', $output);
    }

    #[Test]
    public function temporary_files_and_config_cache_stay_inside_the_e2e_runtime(): void
    {
        $runtime = E2eEnvironment::runtimePath().'/';
        $paths = [
            $this->app->bootstrapPath(),
            $this->app->storagePath(),
            $this->app->getCachedConfigPath(),
            (string) $this->app['config']->get('view.compiled'),
            (string) $this->app['config']->get('session.files'),
            (string) $this->app['config']->get('cache.stores.file.path'),
        ];

        foreach ($paths as $path) {
            $this->assertStringStartsWith($runtime, $path, $path);
        }

        $this->assertFalse($this->app->configurationIsCached());
        $this->assertFileDoesNotExist($this->app->getCachedConfigPath());
    }

    #[Test]
    public function identifying_the_process_does_not_touch_the_development_bootstrap_cache(): void
    {
        $before = $this->directoryStamp(dirname(__DIR__, 2).'/bootstrap/cache');

        $process = $this->runScript('tests/E2e/bin/identify.php', 60);

        $this->assertSame(0, $process->getExitCode(), $process->getErrorOutput());
        $this->assertSame($before, $this->directoryStamp(dirname(__DIR__, 2).'/bootstrap/cache'));
    }

    #[Test]
    public function the_dedicated_user_only_sees_the_e2e_database(): void
    {
        $schemas = array_map(
            static fn (object $row): string => (string) $row->Database,
            $this->app['db']->select('SHOW DATABASES'),
        );

        $this->assertContains('tdm_e2e', $schemas);
        $this->assertNotContains('tdm', $schemas);
        $this->assertNotContains('tdm_concurrency', $schemas);
        $this->assertNotContains('mysql', $schemas);
        $this->assertSame([], array_values(array_diff($schemas, ['information_schema', 'tdm_e2e'])));
    }

    #[Test]
    public function the_dedicated_user_cannot_read_the_other_application_databases(): void
    {
        foreach (['tdm', 'tdm_concurrency'] as $schema) {
            try {
                $this->app['db']->select('SELECT COUNT(*) AS c FROM `'.$schema.'`.migrations');
                $this->fail("El usuario leyó la base {$schema}.");
            } catch (QueryException) {
                $this->app['db']->disconnect(E2eDatabaseGuard::CONNECTION);
                $this->addToAssertionCount(1);
            }
        }
    }

    #[Test]
    public function schema_privileges_cover_only_the_e2e_database(): void
    {
        $rows = $this->app['db']->select(
            'SELECT DISTINCT TABLE_SCHEMA AS schema_name FROM information_schema.schema_privileges WHERE GRANTEE = ?',
            ["'tdm_e2e'@'%'"],
        );
        $schemas = array_map(static fn (object $row): string => (string) $row->schema_name, $rows);
        sort($schemas);

        $this->assertSame(['tdm_e2e'], $schemas);
    }

    #[Test]
    public function a_wrong_database_name_is_rejected_before_leaving_tdm_e2e(): void
    {
        $this->assertSame('tdm_e2e', $this->currentDatabase());

        $this->app['config']->set('database.connections.mysql.database', 'tdm');

        try {
            E2eDatabaseGuard::ensureSafe($this->app);
            $this->fail('La salvaguarda aceptó la base tdm.');
        } catch (RuntimeException $exception) {
            $this->assertStringContainsString("debe ser 'tdm_e2e' y es 'tdm'", $exception->getMessage());
        }

        $this->assertSame('tdm_e2e', $this->currentDatabase());
    }

    #[Test]
    public function a_wrong_username_is_rejected(): void
    {
        $this->assertGuardRejects(
            fn () => $this->app['config']->set('database.connections.mysql.username', 'tdm'),
            "debe ser 'tdm_e2e' y es 'tdm'",
        );
    }

    #[Test]
    public function a_non_local_host_is_rejected(): void
    {
        $this->assertGuardRejects(
            fn () => $this->app['config']->set('database.connections.mysql.host', 'db.example'),
            "El host 'db.example' no es un host local permitido",
        );
    }

    #[Test]
    public function a_database_url_is_rejected_without_echoing_it(): void
    {
        $this->app['config']->set('database.connections.mysql.url', 'mysql://cuenta:secreto@db/tdm');

        try {
            E2eDatabaseGuard::ensureSafe($this->app);
            $this->fail('La salvaguarda aceptó DB_URL.');
        } catch (RuntimeException $exception) {
            $this->assertStringContainsString('DB_URL debe estar vacía', $exception->getMessage());
            $this->assertStringNotContainsString('secreto', $exception->getMessage());
            $this->assertStringNotContainsString('mysql://', $exception->getMessage());
        }
    }

    #[Test]
    public function another_application_environment_is_rejected(): void
    {
        $this->app->instance('env', 'testing');

        $this->assertGuardRejects(
            static function (): void {},
            "APP_ENV debe ser 'local' y es 'testing'",
        );
    }

    #[Test]
    public function redis_cache_is_rejected(): void
    {
        $this->assertGuardRejects(
            fn () => $this->app['config']->set('cache.default', 'redis'),
            "La configuración 'cache.default' debe ser 'database' y es 'redis'",
        );
    }

    #[Test]
    public function the_booted_process_keeps_the_e2e_realm_and_does_not_point_laravel_at_the_development_env_file(): void
    {
        E2eStackGuard::assertProcessEnvironment();

        $this->assertSame(E2eEnvironment::KEYCLOAK_ISSUER, rtrim((string) $this->app['config']->get('keycloak.issuer'), '/'));
        $this->assertSame(
            E2eEnvironment::KEYCLOAK_OIDC_BASE_URL,
            rtrim((string) $this->app['config']->get('keycloak.oidc_base_url'), '/'),
        );
        $this->assertSame(
            ['http://localhost:5174', 'http://127.0.0.1:5174'],
            array_values($this->app['config']->get('cors.allowed_origins')),
        );
        $this->assertSame([], $this->app['config']->get('cors.allowed_origins_patterns'));
        $this->assertFalse($this->app['config']->get('cors.supports_credentials'));
        $this->assertSame(E2eEnvironment::ISOLATED_ENVIRONMENT_FILE, $this->app->environmentFile());
        $this->assertFileDoesNotExist(
            dirname(__DIR__, 2).'/'.E2eEnvironment::ISOLATED_ENVIRONMENT_FILE,
        );
    }

    #[Test]
    public function a_development_issuer_is_rejected(): void
    {
        $this->assertGuardRejects(
            fn () => $this->app['config']->set('keycloak.issuer', 'http://localhost:8180/realms/tdm'),
            "La configuración 'keycloak.issuer' debe ser la del realm tdm-e2e.",
        );
    }

    #[Test]
    public function a_process_with_the_development_issuer_stops_without_reading_that_file(): void
    {
        /** @var array<string, string> $variables */
        $variables = require __DIR__.'/environment.php';
        $variables['KEYCLOAK_ISSUER'] = 'http://localhost:8180/realms/tdm';
        $variables['PATH'] = getenv('PATH') ?: '/usr/bin:/bin';

        $process = new Process(
            [
                'php',
                '-r',
                <<<'PHP'
                require 'vendor/autoload.php';
                try {
                    Tests\E2e\Support\E2eStackGuard::assertProcessEnvironment();
                    fwrite(STDERR, "accepted\n");
                    exit(2);
                } catch (RuntimeException $exception) {
                    fwrite(STDOUT, $exception->getMessage());
                }
                PHP,
            ],
            dirname(__DIR__, 2),
            $variables,
        );
        $process->setTimeout(30);
        $process->run();

        $output = $process->getOutput().$process->getErrorOutput();
        $this->assertSame(0, $process->getExitCode(), $output);
        $this->assertStringContainsString('KEYCLOAK_ISSUER', $output);
        $this->assertStringContainsString('No se leyó backend/.env', $output);
        $this->assertStringNotContainsString('base64:', $output);
        $this->assertStringNotContainsString('realms/tdm', $output);
    }

    #[Test]
    public function the_development_app_key_is_rejected(): void
    {
        $parsed = Dotenv::parse((string) file_get_contents(dirname(__DIR__, 2).'/.env'));
        $developmentKey = $parsed['APP_KEY'] ?? null;

        if (! is_string($developmentKey) || $developmentKey === '') {
            $this->markTestSkipped('backend/.env no tiene APP_KEY para comparar.');
        }

        $this->app['config']->set('app.key', $developmentKey);

        try {
            E2eDatabaseGuard::ensureSafe($this->app);
            $this->fail('La salvaguarda aceptó la APP_KEY de desarrollo.');
        } catch (RuntimeException $exception) {
            $this->assertStringContainsString('coincide con la de backend/.env', $exception->getMessage());
            $this->assertStringNotContainsString('base64:', $exception->getMessage());
        }
    }

    #[Test]
    public function a_cached_configuration_file_is_refused_before_boot(): void
    {
        $cache = E2eEnvironment::bootstrapPath().'/cache/config.php';
        $this->assertFileDoesNotExist($cache);
        file_put_contents($cache, "<?php return ['loaded' => true];\n");

        try {
            $process = $this->runScript('tests/E2e/bin/identify.php', 60);

            $this->assertNotSame(0, $process->getExitCode());
            $this->assertStringContainsString('hay una caché de configuración', $process->getErrorOutput());
            $this->assertStringNotContainsString('loaded', $process->getOutput().$process->getErrorOutput());
        } finally {
            if (is_file($cache)) {
                unlink($cache);
            }
        }
    }

    #[Test]
    public function rebuild_stops_before_drop_when_the_configuration_is_rejected(): void
    {
        $this->assertSame('tdm_e2e', $this->currentDatabase());
        $this->app['config']->set('database.connections.mysql.database', 'tdm');

        try {
            E2eReset::rebuild($this->app);
            $this->fail('rebuild continuó con la base tdm.');
        } catch (RuntimeException $exception) {
            $this->assertStringContainsString("debe ser 'tdm_e2e' y es 'tdm'", $exception->getMessage());
        }

        $this->assertSame('tdm_e2e', $this->currentDatabase());
    }

    #[Test]
    public function a_second_reset_is_rejected_while_another_run_holds_the_lock(): void
    {
        $ready = $this->runScript('tests/E2e/bin/reset.php');
        $this->assertSame(0, $ready->getExitCode(), $ready->getErrorOutput());

        $before = $this->tournamentCount();
        $this->assertGreaterThan(0, $before);

        $holder = new Process(
            ['php', 'tests/E2e/bin/hold-lock.php', '40'],
            dirname(__DIR__, 2),
        );
        $holder->setTimeout(50);
        $holder->start();

        try {
            $holder->waitUntil(fn (): bool => str_contains($holder->getOutput(), "acquired\n"));

            $rejected = $this->runScript('tests/E2e/bin/reset.php', 60);

            $this->assertNotSame(0, $rejected->getExitCode());
            $this->assertStringContainsString('otra ejecución E2E está en curso', $rejected->getErrorOutput());
            $this->assertSame($before, $this->tournamentCount());
        } finally {
            $holder->stop(1);
        }
    }

    #[Test]
    public function two_consecutive_resets_reproduce_the_same_initial_data(): void
    {
        $firstRun = $this->runScript('tests/E2e/bin/reset.php');
        $this->assertSame(0, $firstRun->getExitCode(), $firstRun->getErrorOutput());
        $first = $this->fingerprint();

        $secondRun = $this->runScript('tests/E2e/bin/reset.php');
        $this->assertSame(0, $secondRun->getExitCode(), $secondRun->getErrorOutput());
        $second = $this->fingerprint();

        $this->assertSame($first, $second);
        $this->assertContains('Torneo Demo TDM', $first['tournaments']);
        $this->assertNotEmpty($first['players']);
        $this->assertNotEmpty($first['competitions']);
    }

    private function assertGuardRejects(callable $sabotage, string $fragment): void
    {
        $sabotage();

        try {
            E2eDatabaseGuard::ensureSafe($this->app);
            $this->fail('La salvaguarda aceptó una configuración incorrecta.');
        } catch (RuntimeException $exception) {
            $this->assertStringContainsString('Salvaguarda de E2E:', $exception->getMessage());
            $this->assertStringContainsString($fragment, $exception->getMessage());
        }
    }

    private function currentDatabase(): string
    {
        return (string) $this->app['db']->selectOne('SELECT DATABASE() AS current_database')->current_database;
    }

    private function tournamentCount(): int
    {
        $this->app['db']->disconnect(E2eDatabaseGuard::CONNECTION);

        return (int) $this->app['db']->table('tournaments')->count();
    }

    /**
     * @return array{counts: array<string, int>, tournaments: list<string>, players: list<string>, competitions: list<string>}
     */
    private function fingerprint(): array
    {
        $this->app['db']->disconnect(E2eDatabaseGuard::CONNECTION);
        $connection = $this->app['db']->connection(E2eDatabaseGuard::CONNECTION);
        $counts = [];

        foreach ($connection->select('SHOW TABLES') as $row) {
            $table = (string) array_values((array) $row)[0];
            $counts[$table] = (int) $connection->table($table)->count();
        }

        ksort($counts);

        return [
            'counts' => $counts,
            'tournaments' => $connection->table('tournaments')->orderBy('name')->pluck('name')->all(),
            'players' => $connection->table('players')->orderBy('nickname')->pluck('nickname')->all(),
            'competitions' => $connection->table('competitions')->orderBy('name')->pluck('name')->all(),
        ];
    }

    /**
     * @return array<string, string>
     */
    private function directoryStamp(string $directory): array
    {
        if (! is_dir($directory)) {
            return [];
        }

        $stamp = [];
        $iterator = new RecursiveIteratorIterator(
            new RecursiveDirectoryIterator($directory, FilesystemIterator::SKIP_DOTS),
        );

        foreach ($iterator as $file) {
            if (! $file->isFile()) {
                continue;
            }

            $stamp[$file->getPathname()] = $file->getMTime().':'.$file->getSize();
        }

        ksort($stamp);

        return $stamp;
    }

    private function runScript(string $script, int $timeout = 180): Process
    {
        $process = new Process(['php', $script], dirname(__DIR__, 2));
        $process->setTimeout($timeout);
        $process->run();

        return $process;
    }
}
