<?php

/*
 * Lee la clasificación final de una competencia en tdm_e2e.
 * No toma el lock y no escribe.
 *
 * Uso (dentro de app-e2e, desde backend/):
 *   php tests/E2e/bin/final-standings.php "Nombre del torneo" "Nombre de la competencia"
 */

use Tests\E2e\Support\E2eDatabaseGuard;
use Tests\E2e\Support\E2eEnvironment;

require dirname(__DIR__, 3).'/vendor/autoload.php';

if ($argc !== 3 || $argv[1] === '' || $argv[2] === '') {
    fwrite(STDERR, "Uso: php tests/E2e/bin/final-standings.php <torneo> <competencia>\n");
    exit(1);
}

$tournamentName = $argv[1];
$competitionName = $argv[2];

try {
    $app = E2eEnvironment::bootGuardedApplication();
    $connection = $app['db']->connection(E2eDatabaseGuard::CONNECTION);
    $database = (string) $connection->scalar('SELECT DATABASE()');

    $tournaments = $connection->table('tournaments')
        ->where('name', $tournamentName)
        ->get(['id', 'name', 'status']);

    if ($tournaments->count() !== 1) {
        throw new RuntimeException("El torneo «{$tournamentName}» no es único en {$database}.");
    }

    $tournament = $tournaments->first();
    $competitions = $connection->table('competitions')
        ->where('tournament_id', $tournament->id)
        ->where('name', $competitionName)
        ->get(['id', 'name']);

    if ($competitions->count() !== 1) {
        throw new RuntimeException("La competencia «{$competitionName}» no es única en el torneo.");
    }

    $competition = $competitions->first();
    $standings = $connection->table('competition_final_standings')
        ->where('competition_id', $competition->id)
        ->orderBy('position')
        ->orderBy('display_name_snapshot')
        ->orderBy('competition_entry_id')
        ->get([
            'display_name_snapshot',
            'position',
            'position_range_end',
            'source',
        ]);
} catch (Throwable $exception) {
    fwrite(STDERR, $exception->getMessage().PHP_EOL);
    exit(1);
} finally {
    if (isset($app)) {
        $app['db']->disconnect(E2eDatabaseGuard::CONNECTION);
    }
}

fwrite(STDOUT, json_encode([
    'database' => $database,
    'tournament_name' => (string) $tournament->name,
    'tournament_status' => (string) $tournament->status,
    'competition_name' => (string) $competition->name,
    'standings' => $standings->map(static fn (object $row): array => [
        'display_name' => (string) $row->display_name_snapshot,
        'position' => (int) $row->position,
        'position_range_end' => (int) $row->position_range_end,
        'source' => (string) $row->source,
    ])->values()->all(),
], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR).PHP_EOL);

exit(0);
