<?php

/*
 * Lee el estado deportivo de una competencia en tdm_e2e para comparar aislamiento.
 * No toma el lock y no escribe.
 *
 * Uso (dentro de app-e2e, desde backend/):
 *   php tests/E2e/bin/competition-isolation-state.php "Nombre del torneo" "Nombre de la competencia"
 */

use App\Models\Competition;
use App\Support\Competition\CompetitionStatusResolver;
use Tests\E2e\Support\E2eDatabaseGuard;
use Tests\E2e\Support\E2eEnvironment;

require dirname(__DIR__, 3).'/vendor/autoload.php';

if ($argc !== 3 || $argv[1] === '' || $argv[2] === '') {
    fwrite(STDERR, "Uso: php tests/E2e/bin/competition-isolation-state.php <torneo> <competencia>\n");
    exit(1);
}

$tournamentName = $argv[1];
$competitionName = $argv[2];

try {
    $app = E2eEnvironment::bootGuardedApplication();
    $connection = $app['db']->connection(E2eDatabaseGuard::CONNECTION);
    $identity = $connection->selectOne(
        'SELECT DATABASE() AS current_database, CURRENT_USER() AS current_user_name',
    );
    $database = (string) $identity->current_database;
    $user = (string) $identity->current_user_name;

    if ($database !== E2eEnvironment::DATABASE) {
        throw new RuntimeException("La base efectiva debe ser '".E2eEnvironment::DATABASE."' y es '{$database}'.");
    }

    if (! str_starts_with($user, E2eEnvironment::USERNAME.'@')) {
        throw new RuntimeException("El usuario efectivo debe ser '".E2eEnvironment::USERNAME."' y es '{$user}'.");
    }

    $tournaments = $connection->table('tournaments')
        ->where('name', $tournamentName)
        ->get(['id', 'name', 'status', 'closed_at']);

    if ($tournaments->count() !== 1) {
        throw new RuntimeException("El torneo «{$tournamentName}» no es único en {$database}.");
    }

    $tournament = $tournaments->first();
    $competitions = $connection->table('competitions')
        ->where('tournament_id', $tournament->id)
        ->where('name', $competitionName)
        ->get([
            'id',
            'name',
            'type',
            'format',
            'team_size',
            'team_tie_format_id',
            'qualified_per_group',
            'third_place_mode',
            'points_per_set',
            'group_stage_best_of',
            'knockout_stage_best_of',
            'semifinal_best_of',
            'final_best_of',
        ]);

    if ($competitions->count() !== 1) {
        throw new RuntimeException("La competencia «{$competitionName}» no es única en el torneo.");
    }

    $competition = $competitions->first();
    $competitionId = (int) $competition->id;
    $competitionModel = Competition::query()->findOrFail($competitionId);

    if ((int) $competitionModel->tournament_id !== (int) $tournament->id) {
        throw new RuntimeException("La competencia «{$competitionName}» no pertenece al torneo «{$tournamentName}».");
    }

    $status = CompetitionStatusResolver::resolve($competitionModel);
    $format = $competition->team_tie_format_id === null
        ? null
        : $connection->table('team_tie_formats')
            ->where('id', $competition->team_tie_format_id)
            ->first(['name', 'victories_required']);

    $entryRows = $connection->table('competition_entries')
        ->where('competition_id', $competitionId)
        ->orderBy('id')
        ->get(['id', 'display_name', 'status']);

    $memberRows = $connection->table('competition_entry_members as members')
        ->join('players', 'players.id', '=', 'members.player_id')
        ->where('members.competition_id', $competitionId)
        ->orderBy('members.competition_entry_id')
        ->orderBy('members.member_order')
        ->orderBy('members.id')
        ->get([
            'members.id',
            'members.competition_entry_id',
            'members.player_id',
            'members.member_order',
            'members.checked_in_at',
            'players.first_name',
            'players.last_name',
        ]);

    $membersByEntry = [];
    $memberNames = [];
    $members = [];

    foreach ($memberRows as $member) {
        $name = trim($member->first_name.' '.$member->last_name);
        $memberNames[(int) $member->id] = $name;
        $payload = [
            'id' => (int) $member->id,
            'player_id' => (int) $member->player_id,
            'display_name' => $name,
            'member_order' => (int) $member->member_order,
            'checked_in' => $member->checked_in_at !== null,
            'checked_in_at' => $member->checked_in_at === null ? null : (string) $member->checked_in_at,
        ];
        $membersByEntry[(int) $member->competition_entry_id][] = $payload;
        $members[] = $payload + ['competition_entry_id' => (int) $member->competition_entry_id];
    }

    usort($members, static function (array $left, array $right): int {
        return [$left['display_name'], $left['member_order'], $left['id']]
            <=> [$right['display_name'], $right['member_order'], $right['id']];
    });

    $entryNames = [];
    $entries = [];

    foreach ($entryRows as $entry) {
        $entryMembers = $membersByEntry[(int) $entry->id] ?? [];
        $storedName = trim((string) ($entry->display_name ?? ''));
        $displayName = $storedName !== ''
            ? $storedName
            : implode(' / ', array_column($entryMembers, 'display_name'));
        $entryNames[(int) $entry->id] = $displayName;
        $entries[] = [
            'id' => (int) $entry->id,
            'display_name' => $displayName,
            'status' => (string) $entry->status,
            'members' => $entryMembers,
            'checked_in_count' => count(array_filter(
                $entryMembers,
                static fn (array $member): bool => $member['checked_in'],
            )),
        ];
    }

    usort($entries, static function (array $left, array $right): int {
        return [$left['display_name'], $left['id']] <=> [$right['display_name'], $right['id']];
    });

    $groupRows = $connection->table('groups')
        ->where('competition_id', $competitionId)
        ->orderBy('name')
        ->orderBy('id')
        ->get(['id', 'name']);
    $groupNames = [];

    foreach ($groupRows as $group) {
        $groupNames[(int) $group->id] = (string) $group->name;
    }

    $groupEntryRows = $connection->table('group_entries')
        ->where('competition_id', $competitionId)
        ->orderBy('group_id')
        ->orderBy('competition_entry_id')
        ->orderBy('id')
        ->get(['group_id', 'competition_entry_id', 'status', 'status_reason']);
    $groupEntries = [];

    foreach ($groupEntryRows as $groupEntry) {
        $groupEntries[(int) $groupEntry->group_id][] = [
            'display_name' => $entryNames[(int) $groupEntry->competition_entry_id] ?? '',
            'status' => (string) $groupEntry->status,
            'status_reason' => $groupEntry->status_reason === null ? null : (string) $groupEntry->status_reason,
        ];
    }

    $groups = [];

    foreach ($groupRows as $group) {
        $entriesInGroup = $groupEntries[(int) $group->id] ?? [];
        usort($entriesInGroup, static fn (array $left, array $right): int => $left['display_name'] <=> $right['display_name']);
        $groups[] = [
            'id' => (int) $group->id,
            'name' => (string) $group->name,
            'entries' => $entriesInGroup,
        ];
    }

    $gameRows = $connection->table('games')
        ->where('competition_id', $competitionId)
        ->orderBy('id')
        ->get([
            'id',
            'group_id',
            'bracket_id',
            'entry1_id',
            'entry2_id',
            'winner_entry_id',
            'status',
            'best_of',
            'sets_to_win',
            'round',
            'bracket_purpose',
            'bracket_round',
            'bracket_match',
            'group_round',
            'group_match',
            'is_bye',
        ]);
    $gameIds = $gameRows->pluck('id')->all();
    $setRows = $gameIds === []
        ? collect()
        : $connection->table('game_sets')
            ->whereIn('game_id', $gameIds)
            ->orderBy('game_id')
            ->orderBy('set_number')
            ->get(['game_id', 'set_number', 'player1_score', 'player2_score']);
    $setsByGame = [];

    foreach ($setRows as $set) {
        $setsByGame[(int) $set->game_id][] = [
            'set_number' => (int) $set->set_number,
            'player1_score' => (int) $set->player1_score,
            'player2_score' => (int) $set->player2_score,
        ];
    }

    $games = $gameRows->map(static function (object $game) use ($entryNames, $groupNames, $setsByGame): array {
        return [
            'id' => (int) $game->id,
            'stage' => $game->group_id !== null ? 'group' : ($game->bracket_id !== null ? 'bracket' : 'other'),
            'group_name' => $game->group_id === null ? null : ($groupNames[(int) $game->group_id] ?? null),
            'round' => $game->round === null ? null : (string) $game->round,
            'bracket_purpose' => $game->bracket_purpose === null ? null : (string) $game->bracket_purpose,
            'bracket_round' => $game->bracket_round === null ? null : (int) $game->bracket_round,
            'bracket_match' => $game->bracket_match === null ? null : (int) $game->bracket_match,
            'group_round' => $game->group_round === null ? null : (int) $game->group_round,
            'group_match' => $game->group_match === null ? null : (int) $game->group_match,
            'entry1' => $game->entry1_id === null ? null : ($entryNames[(int) $game->entry1_id] ?? null),
            'entry2' => $game->entry2_id === null ? null : ($entryNames[(int) $game->entry2_id] ?? null),
            'winner' => $game->winner_entry_id === null ? null : ($entryNames[(int) $game->winner_entry_id] ?? null),
            'status' => (string) $game->status,
            'best_of' => $game->best_of === null ? null : (int) $game->best_of,
            'sets_to_win' => $game->sets_to_win === null ? null : (int) $game->sets_to_win,
            'is_bye' => (bool) $game->is_bye,
            'sets' => $setsByGame[(int) $game->id] ?? [],
            'sets_count' => count($setsByGame[(int) $game->id] ?? []),
        ];
    })->sortBy([
        ['stage', 'asc'],
        ['group_name', 'asc'],
        ['round', 'asc'],
        ['bracket_purpose', 'asc'],
        ['entry1', 'asc'],
        ['entry2', 'asc'],
        ['id', 'asc'],
    ])->values()->all();

    $origins = $connection->table('bracket_entry_origins')
        ->where('competition_id', $competitionId)
        ->orderBy('group_name')
        ->orderBy('group_position')
        ->orderBy('competition_entry_id')
        ->get(['competition_entry_id', 'group_name', 'group_position'])
        ->map(static fn (object $origin): array => [
            'display_name' => $entryNames[(int) $origin->competition_entry_id] ?? '',
            'group_name' => (string) $origin->group_name,
            'group_position' => (int) $origin->group_position,
        ])
        ->sortBy([
            ['display_name', 'asc'],
            ['group_name', 'asc'],
            ['group_position', 'asc'],
        ])
        ->values()
        ->all();

    $tieRows = $connection->table('team_ties')
        ->where('competition_id', $competitionId)
        ->orderBy('id')
        ->get([
            'id',
            'group_id',
            'bracket_id',
            'entry1_id',
            'entry2_id',
            'winner_entry_id',
            'status',
            'format_name',
            'victories_required',
            'round',
            'bracket_purpose',
            'bracket_round',
            'group_round',
        ]);
    $tieIds = $tieRows->pluck('id')->all();
    $rubberRows = $tieIds === []
        ? collect()
        : $connection->table('team_tie_games')
            ->whereIn('team_tie_id', $tieIds)
            ->orderBy('team_tie_id')
            ->orderBy('slot_order')
            ->get(['id', 'team_tie_id', 'game_id', 'slot_order', 'modality']);
    $gamesById = [];

    foreach ($gameRows as $game) {
        $gamesById[(int) $game->id] = $game;
    }

    $rubberIds = $rubberRows->pluck('id')->all();
    $lineupRows = $rubberIds === []
        ? collect()
        : $connection->table('team_tie_game_members')
            ->whereIn('team_tie_game_id', $rubberIds)
            ->orderBy('team_tie_game_id')
            ->orderBy('side')
            ->orderBy('player_order')
            ->orderBy('id')
            ->get(['team_tie_game_id', 'competition_entry_member_id', 'side', 'player_order']);
    $lineups = [];

    foreach ($lineupRows as $lineup) {
        $lineups[(int) $lineup->team_tie_game_id][(string) $lineup->side][] = $memberNames[(int) $lineup->competition_entry_member_id] ?? '';
    }

    $rubbersByTie = [];

    foreach ($rubberRows as $rubber) {
        $game = $gamesById[(int) $rubber->game_id] ?? null;
        $sets = $setsByGame[(int) $rubber->game_id] ?? [];
        $winnerId = $game?->winner_entry_id;
        $rubbersByTie[(int) $rubber->team_tie_id][] = [
            'slot_order' => (int) $rubber->slot_order,
            'modality' => (string) $rubber->modality,
            'status' => $game === null ? null : (string) $game->status,
            'best_of' => $game?->best_of === null ? null : (int) $game->best_of,
            'sets_to_win' => $game?->sets_to_win === null ? null : (int) $game->sets_to_win,
            'winner' => $winnerId === null ? null : ($entryNames[(int) $winnerId] ?? null),
            'sets' => $sets,
            'sets_count' => count($sets),
            'lineup' => [
                'entry1' => $lineups[(int) $rubber->id]['entry1'] ?? [],
                'entry2' => $lineups[(int) $rubber->id]['entry2'] ?? [],
            ],
        ];
    }

    $teamTies = $tieRows->map(static function (object $tie) use ($entryNames, $groupNames, $rubbersByTie): array {
        $rubbers = $rubbersByTie[(int) $tie->id] ?? [];
        usort($rubbers, static fn (array $left, array $right): int => $left['slot_order'] <=> $right['slot_order']);
        $entry1 = $entryNames[(int) $tie->entry1_id] ?? '';
        $entry2 = $tie->entry2_id === null ? null : ($entryNames[(int) $tie->entry2_id] ?? '');
        $score = ['entry1' => 0, 'entry2' => 0];

        foreach ($rubbers as $rubber) {
            if ($rubber['status'] !== 'finished' || $rubber['winner'] === null) {
                continue;
            }

            if ($rubber['winner'] === $entry1) {
                $score['entry1']++;
            } elseif ($rubber['winner'] === $entry2) {
                $score['entry2']++;
            }
        }

        return [
            'id' => (int) $tie->id,
            'stage' => $tie->group_id === null ? 'bracket' : 'group',
            'group_name' => $tie->group_id === null ? null : ($groupNames[(int) $tie->group_id] ?? null),
            'round' => $tie->round === null ? null : (string) $tie->round,
            'bracket_purpose' => $tie->bracket_purpose === null ? null : (string) $tie->bracket_purpose,
            'entry1' => $entry1,
            'entry2' => $entry2,
            'winner' => $tie->winner_entry_id === null ? null : ($entryNames[(int) $tie->winner_entry_id] ?? null),
            'status' => (string) $tie->status,
            'format_name' => (string) $tie->format_name,
            'victories_required' => (int) $tie->victories_required,
            'score' => $score,
            'rubbers' => $rubbers,
        ];
    })->sortBy([
        ['stage', 'asc'],
        ['group_name', 'asc'],
        ['entry1', 'asc'],
        ['entry2', 'asc'],
        ['id', 'asc'],
    ])->values()->all();

    $standings = $connection->table('competition_final_standings')
        ->where('competition_id', $competitionId)
        ->orderBy('position')
        ->orderBy('display_name_snapshot')
        ->orderBy('competition_entry_id')
        ->get([
            'display_name_snapshot',
            'position',
            'position_range_end',
            'source',
        ])
        ->map(static fn (object $row): array => [
            'display_name' => (string) $row->display_name_snapshot,
            'position' => (int) $row->position,
            'position_range_end' => (int) $row->position_range_end,
            'source' => (string) $row->source,
        ])
        ->values()
        ->all();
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
    'tournament' => [
        'id' => (int) $tournament->id,
        'name' => (string) $tournament->name,
        'status' => (string) $tournament->status,
        'closed_at' => $tournament->closed_at === null ? null : (string) $tournament->closed_at,
    ],
    'competition' => [
        'id' => $competitionId,
        'name' => (string) $competition->name,
        'type' => (string) $competition->type,
        'format' => (string) $competition->format,
        'team_size' => $competition->team_size === null ? null : (int) $competition->team_size,
        'format_name' => $format?->name === null ? null : (string) $format->name,
        'victories_required' => $format?->victories_required === null ? null : (int) $format->victories_required,
        'qualified_per_group' => (int) $competition->qualified_per_group,
        'third_place_mode' => (string) $competition->third_place_mode,
        'points_per_set' => (int) $competition->points_per_set,
        'group_stage_best_of' => (int) $competition->group_stage_best_of,
        'knockout_stage_best_of' => (int) $competition->knockout_stage_best_of,
        'semifinal_best_of' => (int) $competition->semifinal_best_of,
        'final_best_of' => (int) $competition->final_best_of,
        'status_code' => (string) $status['code'],
        'status_label' => (string) $status['label'],
    ],
    'entries' => $entries,
    'members' => $members,
    'groups' => $groups,
    'games' => $games,
    'origins' => $origins,
    'team_ties' => $teamTies,
    'standings' => $standings,
], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR).PHP_EOL);

exit(0);
