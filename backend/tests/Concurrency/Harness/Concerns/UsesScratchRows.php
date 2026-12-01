<?php

namespace Tests\Concurrency\Harness\Concerns;

use Illuminate\Database\Connection;
use Illuminate\Database\QueryException;
use Tests\Concurrency\Support\ActorProcess;
use Tests\Concurrency\Support\Barrier;

/**
 * Filas auxiliares para las pruebas del harness, en la tabla `cache` de
 * tdm_concurrency (la suite usa CACHE_STORE=array, así que la aplicación no
 * la utiliza). Las claves llevan el prefijo `scratch:` y el id de ejecución.
 */
trait UsesScratchRows
{
    protected function setUpUsesScratchRows(): void
    {
        $this->connection()->table('cache')->where('key', 'like', 'scratch:%')->delete();
    }

    protected function scratchKey(string $name): string
    {
        return 'scratch:'.$this->concurrency()->id.':'.$name;
    }

    protected function insertScratch(string $key, string $value): void
    {
        $this->connection()->table('cache')->insert(['key' => $key, 'value' => $value, 'expiration' => 0]);
    }

    protected function scratchValue(string $key): ?string
    {
        return $this->connection()->table('cache')->where('key', $key)->value('value');
    }

    /**
     * true si la fila está libre de locks: un FOR UPDATE NOWAIT en una
     * conexión auxiliar la obtiene sin esperar (y la suelta enseguida).
     */
    protected function scratchRowIsUnlocked(string $key): bool
    {
        $probe = $this->concurrency()->connection('probe');
        $probe->beginTransaction();

        try {
            $probe->select('SELECT `key` FROM cache WHERE `key` = ? FOR UPDATE NOWAIT', [$key]);

            return true;
        } catch (QueryException $exception) {
            if ((int) ($exception->errorInfo[1] ?? 0) === 1205) {
                return false;
            }

            throw $exception;
        } finally {
            $probe->rollBack();
        }
    }

    /**
     * Actor que ejecuta sentencias SQL (tarea `sql`).
     *
     * @param  list<array{sql: string, bindings?: list<mixed>, mode?: string}>  $statements
     * @param  list<Barrier>  $barriers
     * @param  array<string, mixed>  $options
     * @param  array<string, mixed>  $arguments  Argumentos extra de la tarea (transaction, attempts).
     */
    protected function sqlActor(
        string $name,
        array $statements,
        array $barriers = [],
        array $options = [],
        array $arguments = [],
    ): ActorProcess {
        return $this->concurrency()->actor($name, 'sql', ['statements' => $statements, ...$arguments], $barriers, $options);
    }

    abstract protected function connection(): Connection;
}
