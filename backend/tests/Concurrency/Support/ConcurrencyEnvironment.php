<?php

namespace Tests\Concurrency\Support;

use Closure;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Foundation\Application;

/**
 * Prepara el entorno de la suite de concurrencia y arranca Laravel contra
 * tdm_concurrency. La usan el bootstrap de PHPUnit, el script de migración y
 * los procesos PHP hijos, de modo que todos validan la base antes de operar.
 */
final class ConcurrencyEnvironment
{
    public const DATABASE = 'tdm_concurrency';

    /**
     * Aplica las variables de tests/Concurrency/environment.php a getenv,
     * $_ENV y $_SERVER. Debe ejecutarse antes de crear la aplicación.
     */
    public static function apply(): void
    {
        /** @var array<string, string> $variables */
        $variables = require dirname(__DIR__).'/environment.php';

        foreach ($variables as $name => $value) {
            putenv("{$name}={$value}");
            $_ENV[$name] = $value;
            $_SERVER[$name] = $value;
        }
    }

    /**
     * Aplica el entorno, arranca la aplicación de consola y ejecuta la
     * salvaguarda de base de datos. Lanza una excepción si la conexión
     * efectiva no es la esperada.
     *
     * @param  (Closure(Application): void)|null  $configure  Ajustes de configuración
     *                                                        previos a la primera conexión
     *                                                        (la salvaguarda los vuelve a validar).
     */
    public static function bootGuardedApplication(?Closure $configure = null): Application
    {
        self::apply();

        /** @var Application $app */
        $app = require dirname(__DIR__, 3).'/bootstrap/app.php';
        $app->make(Kernel::class)->bootstrap();

        if ($configure !== null) {
            $configure($app);
        }

        ConcurrencyDatabaseGuard::ensureSafe($app);

        return $app;
    }
}
