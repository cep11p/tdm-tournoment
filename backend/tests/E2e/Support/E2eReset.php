<?php

namespace Tests\E2e\Support;

use Database\Seeders\DemoArchivedTournamentSeeder;
use Database\Seeders\DemoPlayersSeeder;
use Database\Seeders\DemoTournamentSeeder;
use Database\Seeders\RankingSeeder;
use Database\Seeders\TeamTieFormatSeeder;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Foundation\Application;

/**
 * Recrea tdm_e2e y carga los seeders de demostración ya existentes.
 *
 * La única escritura destructiva está en rebuild(), y su primera línea es
 * la salvaguarda. run() además toma el lock de ejecución.
 */
final class E2eReset
{
    /**
     * @var list<class-string>
     */
    private const SEEDERS = [
        TeamTieFormatSeeder::class,
        RankingSeeder::class,
        DemoPlayersSeeder::class,
        DemoTournamentSeeder::class,
        DemoArchivedTournamentSeeder::class,
    ];

    public static function run(): int
    {
        $app = E2eEnvironment::bootGuardedApplication();
        $lock = E2eRunLock::acquire($app);

        try {
            foreach (E2eDatabaseGuard::identityLines($app) as $line) {
                fwrite(STDOUT, $line.PHP_EOL);
            }

            $status = self::rebuild($app);

            if ($status === 0) {
                $connection = $app['db']->connection(E2eDatabaseGuard::CONNECTION);
                $tournaments = (int) $connection->table('tournaments')->count();
                $players = (int) $connection->table('players')->count();

                fwrite(STDOUT, "Reset de tdm_e2e terminado. Torneos: {$tournaments}. Jugadores: {$players}.".PHP_EOL);
            }

            return $status;
        } finally {
            $lock->release();
            $app['db']->disconnect(E2eDatabaseGuard::CONNECTION);
        }
    }

    /**
     * migrate:fresh y los seeders de demostración. No llama a DatabaseSeeder:
     * ese seeder crea un usuario de factory y solo siembra la demo en ciertos
     * entornos. Los eventos de modelo se silencian, igual que al invocar
     * DatabaseSeeder.
     */
    public static function rebuild(Application $app): int
    {
        E2eDatabaseGuard::ensureSafe($app);

        $kernel = $app->make(Kernel::class);
        $status = $kernel->call('migrate:fresh', [
            '--database' => E2eDatabaseGuard::CONNECTION,
            '--force' => true,
        ]);
        fwrite(STDOUT, $kernel->output());

        if ($status !== 0) {
            return $status;
        }

        foreach (self::SEEDERS as $class) {
            $status = Model::withoutEvents(fn (): int => $kernel->call('db:seed', [
                '--class' => $class,
                '--database' => E2eDatabaseGuard::CONNECTION,
                '--force' => true,
            ]));
            fwrite(STDOUT, $kernel->output());

            if ($status !== 0) {
                return $status;
            }
        }

        return 0;
    }
}
