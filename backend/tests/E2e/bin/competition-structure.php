<?php

/*
 * Lee grupos, partidos de grupo y orígenes de una competencia en tdm_e2e.
 * No toma el lock y no escribe.
 *
 * Uso (dentro de app-e2e, desde backend/):
 *   php tests/E2e/bin/competition-structure.php "Nombre del torneo" "Nombre de la competencia"
 */

use Tests\E2e\Support\E2eDatabaseGuard;
use Tests\E2e\Support\E2eEnvironment;

require dirname(__DIR__, 3).'/vendor/autoload.php';

if ($argc !== 3 || $argv[1] === '' || $argv[2] === '') {
    fwrite(STDERR, "Uso: php tests/E2e/bin/competition-structure.php <torneo> <competencia>\n");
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
        ->get(['id', 'name']);

    if ($tournaments->count() !== 1) {
        throw new RuntimeException("El torneo «{$tournamentName}» no es único en {$database}.");
    }

    $tournament = $tournaments->first();
    $competitions = $connection->table('competitions')
        ->where('tournament_id', $tournament->id)
        ->where('name', $competitionName)
        ->get(['id', 'name', 'format']);

    if ($competitions->count() !== 1) {
        throw new RuntimeException("La competencia «{$competitionName}» no es única en el torneo.");
    }

    $competition = $competitions->first();
    $competitionId = (int) $competition->id;
    $bracketIds = $connection->table('brackets')
        ->where('competition_id', $competitionId)
        ->pluck('id')
        ->all();

    $groupsCount = $connection->table('groups')->where('competition_id', $competitionId)->count();
    $groupEntriesCount = $connection->table('group_entries')->where('competition_id', $competitionId)->count();
    $groupGamesCount = $connection->table('games')
        ->where('competition_id', $competitionId)
        ->whereNotNull('group_id')
        ->count();
    $originsCount = $bracketIds === []
        ? 0
        : $connection->table('bracket_entry_origins')->whereIn('bracket_id', $bracketIds)->count();
    $bracketGamesCount = $connection->table('games')
        ->where('competition_id', $competitionId)
        ->whereNotNull('bracket_id')
        ->count();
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
    'competition_name' => (string) $competition->name,
    'format' => (string) $competition->format,
    'groups_count' => (int) $groupsCount,
    'group_entries_count' => (int) $groupEntriesCount,
    'group_games_count' => (int) $groupGamesCount,
    'origins_count' => (int) $originsCount,
    'bracket_games_count' => (int) $bracketGamesCount,
], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR).PHP_EOL);

exit(0);
