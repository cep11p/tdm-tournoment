<?php

namespace Tests\E2e\Support;

use Illuminate\Foundation\Application;
use RuntimeException;
use Throwable;

/**
 * Impide dos ejecuciones E2E a la vez sobre tdm_e2e.
 *
 * El lock es GET_LOCK de MariaDB en una conexión propia. La suite lo sostiene
 * durante toda la corrida, resets incluidos. Si el proceso muere, el servidor
 * lo libera al cerrar la sesión. No hace falta el privilegio PROCESS.
 */
final class E2eRunLock
{
    public const NAME = 'tdm_e2e_run';

    private const CONNECTION = 'e2e_lock';

    private bool $released = false;

    private int $connectionId = 0;

    private function __construct(private readonly Application $app) {}

    public static function acquire(Application $app): self
    {
        $mysql = $app['config']->get('database.connections.'.E2eDatabaseGuard::CONNECTION);

        if (! is_array($mysql)) {
            throw new RuntimeException('Salvaguarda de E2E: la conexión mysql no está configurada. Operación cancelada.');
        }

        $app['config']->set('database.connections.'.self::CONNECTION, $mysql);
        E2eDatabaseGuard::ensureSafe($app, self::CONNECTION);

        $acquired = $app['db']->connection(self::CONNECTION)->selectOne(
            'SELECT GET_LOCK(?, 0) AS acquired',
            [self::NAME],
        );

        if ((int) ($acquired->acquired ?? 0) !== 1) {
            $app['db']->disconnect(self::CONNECTION);

            throw new RuntimeException(
                'Salvaguarda de E2E: otra ejecución E2E está en curso sobre tdm_e2e. Operación cancelada.',
            );
        }

        $lock = new self($app);
        $lock->connectionId = (int) $app['db']->connection(self::CONNECTION)->selectOne('SELECT CONNECTION_ID() AS id')->id;

        if (! $lock->owned()) {
            $lock->release();

            throw new RuntimeException(
                'Salvaguarda de E2E: el lock no quedó en esta conexión. Operación cancelada.',
            );
        }

        return $lock;
    }

    public function connectionId(): int
    {
        return $this->connectionId;
    }

    /**
     * IS_USED_LOCK devuelve la conexión dueña. Tiene que ser la de este proceso.
     */
    public function owned(): bool
    {
        if ($this->released || $this->connectionId === 0) {
            return false;
        }

        try {
            $row = $this->app['db']->connection(self::CONNECTION)->selectOne(
                'SELECT IS_USED_LOCK(?) AS owner',
                [self::NAME],
            );
        } catch (Throwable) {
            return false;
        }

        return (int) ($row->owner ?? 0) === $this->connectionId;
    }

    public function release(): void
    {
        if ($this->released) {
            return;
        }

        $this->released = true;

        try {
            $this->app['db']->connection(self::CONNECTION)->selectOne(
                'SELECT RELEASE_LOCK(?) AS released',
                [self::NAME],
            );
        } finally {
            $this->app['db']->disconnect(self::CONNECTION);
        }
    }
}
