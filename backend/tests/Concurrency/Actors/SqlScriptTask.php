<?php

namespace Tests\Concurrency\Actors;

use InvalidArgumentException;

/**
 * Tarea del harness (no ejercita lógica de negocio): ejecuta sentencias SQL
 * en la conexión principal, opcionalmente dentro de una transacción real
 * (DB::transaction de nivel 1). Sirve para validar barreras, timeouts y
 * semántica de MariaDB sobre tablas auxiliares.
 *
 * Argumentos:
 *   transaction: bool (por defecto true)
 *   attempts: int (por defecto 1; con más, Laravel reintenta ante errores de concurrencia)
 *   statements: list<{sql: string, bindings?: list<mixed>, mode?: select|statement|affecting}>
 */
final class SqlScriptTask implements ActorTask
{
    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        $statements = $arguments['statements'] ?? [];

        if (! is_array($statements) || $statements === []) {
            throw new InvalidArgumentException('La tarea sql requiere al menos una sentencia.');
        }

        $run = function () use ($statements, $context): array {
            $results = [];

            foreach ($statements as $statement) {
                $sql = (string) ($statement['sql'] ?? '');
                $bindings = (array) ($statement['bindings'] ?? []);

                $results[] = match ($statement['mode'] ?? 'select') {
                    'select' => array_map(
                        static fn (object $row): array => (array) $row,
                        $context->main->select($sql, $bindings),
                    ),
                    'statement' => $context->main->statement($sql, $bindings),
                    'affecting' => $context->main->affectingStatement($sql, $bindings),
                    default => throw new InvalidArgumentException('Modo de sentencia desconocido.'),
                };
            }

            return $results;
        };

        if (! ($arguments['transaction'] ?? true)) {
            return $run();
        }

        $attempts = max(1, (int) ($arguments['attempts'] ?? 1));
        $attempt = 0;

        $results = $context->main->transaction(function () use ($run, &$attempt): array {
            $attempt++;

            return $run();
        }, $attempts);

        return ['attempts_used' => $attempt, 'results' => $results];
    }
}
