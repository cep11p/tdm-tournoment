<?php

namespace Tests\Unit\E2e;

use PHPUnit\Framework\TestCase;
use Symfony\Component\Process\Process;
use Tests\E2e\Support\E2eEnvironment;

class E2eBootstrapWiringTest extends TestCase
{
    public function test_the_front_controller_does_not_need_the_dev_autoload(): void
    {
        $marker = E2eEnvironment::MARKER;
        $root = dirname(__DIR__, 3);
        $index = (string) file_get_contents($root.'/public/index.php');
        $bootstrap = (string) file_get_contents($root.'/bootstrap/app.php');

        $this->assertSame('/run/tdm-e2e', $marker);
        $this->assertStringContainsString("is_file('{$marker}')", $index);
        $this->assertStringContainsString("is_file('{$marker}')", $bootstrap);
        $this->assertLessThan(strpos($index, 'E2eStackGuard::'), strpos($index, "is_file('{$marker}')"));
        $this->assertLessThan(strpos($bootstrap, 'E2eStackGuard::'), strpos($bootstrap, "is_file('{$marker}')"));

        $maintenance = strpos($index, "__DIR__.'/../storage/framework/maintenance.php'");
        $autoload = strpos($index, 'vendor/autoload.php');
        $this->assertNotFalse($maintenance);
        $this->assertNotFalse($autoload);
        $this->assertLessThan($autoload, $maintenance);
    }

    public function test_the_application_boots_without_the_tests_namespace(): void
    {
        $process = $this->php(<<<'PHP'
        $loader = require 'vendor/autoload.php';
        $loader->setPsr4('Tests\\', []);
        putenv('E2E_STACK');
        unset($_ENV['E2E_STACK'], $_SERVER['E2E_STACK']);
        $app = require 'bootstrap/app.php';
        if (class_exists(Tests\E2e\Support\E2eStackGuard::class, false)) {
            fwrite(STDERR, "guard-loaded\n");
            exit(2);
        }
        fwrite(STDOUT, $app::class);
        PHP);

        $this->assertSame(0, $process->getExitCode(), $process->getErrorOutput().$process->getOutput());
        $this->assertSame('Illuminate\\Foundation\\Application', $process->getOutput());
    }

    public function test_e2e_guards_load_by_path_when_the_dev_autoload_is_missing(): void
    {
        $process = $this->php(<<<'PHP'
        $loader = require 'vendor/autoload.php';
        $loader->setPsr4('Tests\\', []);
        putenv('E2E_STACK=true');
        $_ENV['E2E_STACK'] = 'true';
        $_SERVER['E2E_STACK'] = 'true';
        try {
            require 'bootstrap/app.php';
        } catch (Throwable $exception) {
            $message = $exception->getMessage();
            if (str_contains($message, 'not found') || str_contains($message, 'base64:')) {
                fwrite(STDERR, $message);
                exit(2);
            }
            fwrite(STDOUT, $message);
            exit(0);
        }
        if (! class_exists(Tests\E2e\Support\E2eDatabaseGuard::class, false)) {
            fwrite(STDERR, "guard-missing\n");
            exit(2);
        }
        $database = getenv('DB_DATABASE');
        fwrite(STDOUT, 'database='.(is_string($database) ? $database : ''));
        PHP);

        $this->assertSame(0, $process->getExitCode(), $process->getErrorOutput().$process->getOutput());
        $output = $process->getOutput();
        $this->assertFalse(str_contains($output, 'base64:'));
        $this->assertTrue(
            str_contains($output, 'database=tdm_e2e')
            || str_contains($output, 'E2E_DB_PASSWORD')
            || str_contains($output, 'Salvaguarda de E2E'),
            $output,
        );
    }

    private function php(string $code): Process
    {
        $process = new Process(['php', '-r', $code], dirname(__DIR__, 3));
        $process->setTimeout(30);
        $process->run();

        return $process;
    }
}
