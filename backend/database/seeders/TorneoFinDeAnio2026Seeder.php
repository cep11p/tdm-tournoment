<?php

namespace Database\Seeders;

use App\Actions\Competition\CreateCompetitionAction;
use App\Actions\Player\CreatePlayerAction;
use App\Actions\Registration\BulkRegisterPlayersToCompetitionAction;
use App\Actions\Registration\RegisterCompetitionEntryAction;
use App\Actions\Tournament\CreateTournamentAction;
use App\Enums\CompetitionFormat;
use App\Enums\CompetitionType;
use App\Enums\ThirdPlaceMode;
use App\Enums\TournamentStatus;
use App\Models\Category;
use App\Models\Club;
use App\Models\Competition;
use App\Models\CompetitionEntryMember;
use App\Models\Player;
use App\Models\Tournament;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use RuntimeException;

class TorneoFinDeAnio2026Seeder extends Seeder
{
    public const TOURNAMENT_NAME = 'Torneo de fin de año';

    public const TOURNAMENT_DATE = '2026-12-19';

    /** @var array<string, array{name: string, type: CompetitionType, category: string, expected: int}> */
    public const COMPETITIONS = [
        'primera' => ['name' => 'Primera', 'type' => CompetitionType::Singles, 'category' => 'primera', 'expected' => 16],
        'segunda' => ['name' => 'Segunda', 'type' => CompetitionType::Singles, 'category' => 'segunda', 'expected' => 29],
        'tercera' => ['name' => 'Tercera', 'type' => CompetitionType::Singles, 'category' => 'tercera', 'expected' => 33],
        'principiantes' => ['name' => 'Principiantes', 'type' => CompetitionType::Singles, 'category' => 'cuarta', 'expected' => 12],
        'damas' => ['name' => 'Damas', 'type' => CompetitionType::Singles, 'category' => 'libre', 'expected' => 11],
        'dobles' => ['name' => 'Dobles', 'type' => CompetitionType::Doubles, 'category' => 'libre', 'expected' => 16],
    ];

    public ?string $importPath = null;

    /** @var array<string, int> */
    private array $stats = [];

    /** @var array<string, Club> */
    private array $clubs = [];

    public function run(): void
    {
        $path = $this->importPath ?? storage_path('app/imports/fin-de-anio-2026');
        $players = $this->readCsv("{$path}/players.csv", ['ref', 'first_name', 'last_name', 'club', 'player_id', 'notes']);
        $entries = $this->readCsv("{$path}/entries.csv", ['competition_key', 'player_ref', 'partner_ref']);

        $playersByRef = [];
        foreach ($players as $line => $row) {
            if ($row['ref'] === '' || $row['first_name'] === '') {
                $this->fail("players.csv línea {$line}: ref y first_name son obligatorios.");
            }
            if (isset($playersByRef[$row['ref']])) {
                $this->fail("players.csv línea {$line}: referencia duplicada {$row['ref']}.");
            }
            $playersByRef[$row['ref']] = $row;
        }

        $entriesByCompetition = $this->validateEntries($entries, $playersByRef);

        DB::transaction(function () use ($playersByRef, $entriesByCompetition): void {
            $playerIds = $this->resolvePlayers($playersByRef);
            $tournament = $this->findOrCreateTournament();

            foreach (self::COMPETITIONS as $key => $config) {
                $competition = $this->findOrCreateCompetition($tournament, $config);

                if ($config['type'] === CompetitionType::Doubles) {
                    $this->registerPairs($competition, $entriesByCompetition[$key], $playerIds);
                } else {
                    $this->registerSingles($competition, $entriesByCompetition[$key], $playerIds);
                }

                $count = $competition->entries()->count();
                if ($count !== $config['expected']) {
                    $this->fail("{$config['name']}: se esperaban {$config['expected']} inscripciones y hay {$count}.");
                }
            }
        });

        foreach ($this->stats as $label => $value) {
            $this->command?->info("{$label}: {$value}");
        }
    }

    /**
     * @param  array<int, array<string, string>>  $entries
     * @param  array<string, array<string, string>>  $playersByRef
     * @return array<string, list<array<string, string>>>
     */
    private function validateEntries(array $entries, array $playersByRef): array
    {
        $byCompetition = array_fill_keys(array_keys(self::COMPETITIONS), []);
        $seen = [];

        foreach ($entries as $line => $row) {
            $key = $row['competition_key'];
            $config = self::COMPETITIONS[$key] ?? $this->fail("entries.csv línea {$line}: competencia desconocida {$key}.");
            $refs = array_filter([$row['player_ref'], $row['partner_ref']], fn (string $ref): bool => $ref !== '');
            $isDoubles = $config['type'] === CompetitionType::Doubles;

            if ($row['player_ref'] === '' || count($refs) !== ($isDoubles ? 2 : 1)) {
                $this->fail("entries.csv línea {$line}: ".($isDoubles
                    ? 'una pareja de dobles requiere player_ref y partner_ref.'
                    : 'una inscripción singles requiere solo player_ref.'));
            }

            foreach ($refs as $ref) {
                if (! isset($playersByRef[$ref])) {
                    $this->fail("entries.csv línea {$line}: referencia inexistente {$ref}.");
                }
                if (isset($seen[$key][$ref])) {
                    $this->fail("entries.csv línea {$line}: {$ref} aparece más de una vez en {$config['name']}.");
                }
                $seen[$key][$ref] = true;
            }

            $byCompetition[$key][] = $row;
        }

        foreach (self::COMPETITIONS as $key => $config) {
            if (count($byCompetition[$key]) !== $config['expected']) {
                $this->fail(sprintf(
                    'entries.csv: %s tiene %d inscripciones, se esperaban %d.',
                    $config['name'],
                    count($byCompetition[$key]),
                    $config['expected'],
                ));
            }
        }

        return $byCompetition;
    }

    /**
     * @param  array<string, array<string, string>>  $playersByRef
     * @return array<string, int> ref => player id
     */
    private function resolvePlayers(array $playersByRef): array
    {
        $existingByName = Player::query()->get()->groupBy(
            fn (Player $player): string => $this->normalize("{$player->first_name} {$player->last_name}"),
        );
        $createPlayer = app(CreatePlayerAction::class);
        $ids = [];

        foreach ($playersByRef as $ref => $row) {
            $nameKey = $this->normalize("{$row['first_name']} {$row['last_name']}");

            if ($row['player_id'] !== '') {
                $player = Player::query()->find((int) $row['player_id'])
                    ?? $this->fail("Jugador {$ref}: no existe el player_id {$row['player_id']}.");
                if ($this->normalize("{$player->first_name} {$player->last_name}") !== $nameKey) {
                    $this->fail("Jugador {$ref}: el nombre no coincide con el player_id {$player->id}.");
                }
            } else {
                $matches = $existingByName->get($nameKey, collect());
                if ($matches->count() > 1) {
                    $this->fail("Jugador {$ref}: coincidencia ambigua por nombre; indicar player_id.");
                }
                $player = $matches->first();
            }

            if ($player !== null) {
                $this->ensureSameClub($ref, $player, $row['club']);
                $this->count('Jugadores reutilizados');
            } else {
                $player = $createPlayer([
                    'first_name' => $row['first_name'],
                    'last_name' => $row['last_name'],
                    'nickname' => null,
                    'category_id' => null,
                    'club_id' => $row['club'] === '' ? null : $this->findOrCreateClub($row['club'])->id,
                ]);
                $existingByName->put($nameKey, collect([$player]));
                $this->count('Jugadores creados');
            }

            if (in_array($player->id, $ids, true)) {
                $this->fail("Jugador {$ref}: corresponde al mismo jugador que la referencia ".array_search($player->id, $ids, true).'.');
            }
            $ids[$ref] = $player->id;
        }

        return $ids;
    }

    private function ensureSameClub(string $ref, Player $player, string $club): void
    {
        if ($club === '' || $player->club_id === null) {
            return;
        }

        $current = Club::query()->whereKey($player->club_id)->value('name');
        if ($this->normalize((string) $current) !== $this->normalize($club)) {
            $this->fail("Jugador {$ref}: el club {$club} no coincide con el club registrado {$current}.");
        }
    }

    private function findOrCreateClub(string $name): Club
    {
        $key = $this->normalize($name);
        if (isset($this->clubs[$key])) {
            return $this->clubs[$key];
        }

        $matches = Club::query()->get()->filter(
            fn (Club $club): bool => $this->normalize($club->name) === $key,
        );

        if ($matches->count() > 1) {
            $this->fail("Club {$name}: coincidencia ambigua.");
        }

        if ($matches->isNotEmpty()) {
            $this->count('Clubes reutilizados');

            return $this->clubs[$key] = $matches->first();
        }

        $this->count('Clubes creados');

        return $this->clubs[$key] = Club::query()->create(['name' => $name, 'active' => true]);
    }

    private function findOrCreateTournament(): Tournament
    {
        $existing = Tournament::query()
            ->where('name', self::TOURNAMENT_NAME)
            ->whereDate('start_date', self::TOURNAMENT_DATE)
            ->get();

        if ($existing->count() > 1) {
            $this->fail('Existe más de un torneo con el mismo nombre y fecha.');
        }

        if ($existing->isNotEmpty()) {
            $this->count('Torneo reutilizado');

            return $existing->first();
        }

        $this->count('Torneo creado');

        return app(CreateTournamentAction::class)([
            'name' => self::TOURNAMENT_NAME,
            'location' => 'Carmen de Patagones',
            'start_date' => self::TOURNAMENT_DATE,
            'status' => TournamentStatus::Draft,
        ]);
    }

    /**
     * @param  array{name: string, type: CompetitionType, category: string, expected: int}  $config
     */
    private function findOrCreateCompetition(Tournament $tournament, array $config): Competition
    {
        $existing = Competition::query()
            ->where('tournament_id', $tournament->id)
            ->where('name', $config['name'])
            ->first();

        if ($existing !== null) {
            if ($existing->type !== $config['type']) {
                $this->fail("{$config['name']}: la competencia existente tiene otra modalidad.");
            }
            $this->count('Competencias reutilizadas');

            return $existing;
        }

        $categoryId = Category::query()->where('slug', $config['category'])->value('id')
            ?? $this->fail("No existe la categoría {$config['category']}.");

        $this->count('Competencias creadas');

        return app(CreateCompetitionAction::class)([
            'tournament_id' => $tournament->id,
            'name' => $config['name'],
            'type' => $config['type'],
            'category_id' => $categoryId,
            'format' => CompetitionFormat::GroupsKnockout,
            'qualified_per_group' => 2,
            'points_per_set' => 11,
            'group_stage_best_of' => 5,
            'knockout_stage_best_of' => 5,
            'semifinal_best_of' => 5,
            'final_best_of' => 5,
            'third_place_mode' => ThirdPlaceMode::Shared,
        ]);
    }

    /**
     * @param  list<array<string, string>>  $rows
     * @param  array<string, int>  $playerIds
     */
    private function registerSingles(Competition $competition, array $rows, array $playerIds): void
    {
        $ids = array_map(fn (array $row): int => $playerIds[$row['player_ref']], $rows);
        $registered = $this->registeredPlayerIds($competition);
        $missing = array_values(array_diff($ids, $registered));

        if ($missing !== []) {
            app(BulkRegisterPlayersToCompetitionAction::class)($competition->id, $missing);
        }

        $this->count('Inscripciones creadas', count($missing));
        $this->count('Inscripciones reutilizadas', count($ids) - count($missing));
    }

    /**
     * @param  list<array<string, string>>  $rows
     * @param  array<string, int>  $playerIds
     */
    private function registerPairs(Competition $competition, array $rows, array $playerIds): void
    {
        $partnerOf = [];
        $pairs = CompetitionEntryMember::query()
            ->where('competition_id', $competition->id)
            ->get(['competition_entry_id', 'player_id'])
            ->groupBy('competition_entry_id');
        foreach ($pairs as $members) {
            [$x, $y] = $members->pluck('player_id')->all();
            $partnerOf[$x] = $y;
            $partnerOf[$y] = $x;
        }

        foreach ($rows as $row) {
            [$a, $b] = [$playerIds[$row['player_ref']], $playerIds[$row['partner_ref']]];
            $partnerA = $partnerOf[$a] ?? null;
            $partnerB = $partnerOf[$b] ?? null;

            if ($partnerA === $b && $partnerB === $a) {
                $this->count('Inscripciones reutilizadas');

                continue;
            }

            if ($partnerA !== null || $partnerB !== null) {
                $this->fail("Dobles: {$row['player_ref']} / {$row['partner_ref']} contradice una pareja ya inscripta.");
            }

            app(RegisterCompetitionEntryAction::class)([
                'competition_id' => $competition->id,
                'player_ids' => [$a, $b],
            ]);
            $this->count('Inscripciones creadas');
        }
    }

    /**
     * @return list<int>
     */
    private function registeredPlayerIds(Competition $competition): array
    {
        return CompetitionEntryMember::query()
            ->where('competition_id', $competition->id)
            ->pluck('player_id')
            ->all();
    }

    /**
     * @param  list<string>  $header
     * @return array<int, array<string, string>> line number => row
     */
    private function readCsv(string $file, array $header): array
    {
        $handle = is_readable($file) ? fopen($file, 'r') : false;
        if ($handle === false) {
            $this->fail("No se puede leer {$file}.");
        }

        $actual = fgetcsv($handle, escape: '') ?: [];
        $actual[0] = preg_replace('/^\xEF\xBB\xBF/', '', $actual[0] ?? '');
        if (array_map('trim', $actual) !== $header) {
            $this->fail(basename($file).': encabezado esperado '.implode(',', $header).'.');
        }

        $rows = [];
        $line = 1;
        while (($values = fgetcsv($handle, escape: '')) !== false) {
            $line++;
            if ($values === [null]) {
                continue;
            }
            if (count($values) !== count($header)) {
                $this->fail(basename($file)." línea {$line}: cantidad de columnas incorrecta.");
            }
            $rows[$line] = array_combine($header, array_map('trim', $values));
        }
        fclose($handle);

        return $rows;
    }

    private function normalize(string $value): string
    {
        return Str::lower(Str::squish(Str::ascii($value)));
    }

    private function count(string $label, int $amount = 1): void
    {
        $this->stats[$label] = ($this->stats[$label] ?? 0) + $amount;
    }

    private function fail(string $message): never
    {
        throw new RuntimeException($message);
    }
}
