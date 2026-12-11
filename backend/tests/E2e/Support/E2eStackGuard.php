<?php

namespace Tests\E2e\Support;

use RuntimeException;

/**
 * El marcador /run/tdm-e2e identifica a app-e2e sin mirar variables.
 * Si falta el contrato del proceso, la petición termina antes de Laravel
 * y no se lee backend/.env.
 */
final class E2eStackGuard
{
    public static function markerPresent(): bool
    {
        return is_file(E2eEnvironment::MARKER);
    }

    public static function assertProcessEnvironment(): void
    {
        $names = [];

        foreach (E2eEnvironment::processContract() as $name => $expected) {
            $value = getenv($name);

            if (! is_string($value) || $value === '') {
                $names[] = $name;

                continue;
            }

            if ($expected !== null && $value !== $expected) {
                $names[] = $name;
            }
        }

        $appKey = getenv('APP_KEY');

        if (is_string($appKey) && $appKey !== '' && ! self::appKeyIsValid($appKey)) {
            $names[] = 'APP_KEY';
        }

        $databaseUrl = getenv('DB_URL');

        if ($databaseUrl === false || $databaseUrl !== '') {
            $names[] = 'DB_URL';
        }

        $host = getenv('DB_HOST');

        if (! is_string($host) || ! in_array($host, E2eDatabaseGuard::ALLOWED_HOSTS, true)) {
            $names[] = 'DB_HOST';
        }

        $names = array_values(array_unique($names));

        if ($names === []) {
            return;
        }

        throw new RuntimeException(
            'Salvaguarda de E2E: el proceso no tiene el entorno aislado ('.implode(', ', $names).'). '
            .'No se leyó backend/.env. Operación cancelada.',
        );
    }

    /**
     * Respuesta HTTP 500. exit 0 para que PHP-FPM entregue ese estado:
     * un exit distinto hace que nginx responda 502 y oculte el cuerpo.
     */
    public static function abortHttpIfMarked(): void
    {
        if (! self::markerPresent()) {
            return;
        }

        try {
            self::assertProcessEnvironment();
        } catch (RuntimeException $exception) {
            if (! headers_sent()) {
                http_response_code(500);
                header('Content-Type: text/plain; charset=UTF-8');
            }

            echo "E2E sin entorno aislado.\n";
            file_put_contents('php://stderr', $exception->getMessage().PHP_EOL);
            exit(0);
        }
    }

    private static function appKeyIsValid(string $appKey): bool
    {
        if (in_array(preg_match('/^base64:[A-Za-z0-9+\/=]+$/', $appKey), [0, false], true)) {
            return false;
        }

        $decoded = base64_decode(substr($appKey, 7), true);

        return $decoded !== false && strlen($decoded) === 32;
    }
}
