<?php

namespace Tests\Feature\Seed;

use App\Enums\CompetitionType;
use App\Enums\ThirdPlaceMode;
use App\Enums\TournamentStatus;
use App\Models\Club;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\CompetitionEntryMember;
use App\Models\Player;
use App\Models\Tournament;
use Database\Seeders\TorneoFinDeAnio2026Seeder;
use Illuminate\Support\Facades\File;
use RuntimeException;
use Tests\TestCase;

class TorneoFinDeAnio2026SeederTest extends TestCase
{
    private string $dir;

    protected function setUp(): void
    {
        parent::setUp();

        $this->dir = sys_get_temp_dir().'/tdm-fin-de-anio-'.uniqid();
        File::ensureDirectoryExists($this->dir);
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->dir);

        parent::tearDown();
    }

    public function test_creates_tournament_competitions_and_entries(): void
    {
        $this->writeFixture();
        $this->runSeeder();

        $tournament = Tournament::query()->sole();
        $this->assertSame('Torneo de fin de año', $tournament->name);
        $this->assertSame('2026-12-19', $tournament->start_date->toDateString());
        $this->assertSame('Carmen de Patagones', $tournament->location);
        $this->assertSame(TournamentStatus::Draft, $tournament->status);
        $this->assertNull($tournament->published_at);

        $competitions = Competition::query()->with('categoryModel')->get()->keyBy('name');
        $this->assertSame(['Primera', 'Segunda', 'Tercera', 'Principiantes', 'Damas', 'Dobles'], $competitions->keys()->all());
        $this->assertSame('cuarta', $competitions['Principiantes']->categoryModel->slug);
        $this->assertSame(CompetitionType::Doubles, $competitions['Dobles']->type);

        foreach (TorneoFinDeAnio2026Seeder::COMPETITIONS as $config) {
            $competition = $competitions[$config['name']];
            $this->assertSame($config['expected'], $competition->entries()->count());
            $this->assertSame(11, $competition->points_per_set);
            $this->assertSame(2, $competition->qualified_per_group);
            $this->assertSame(5, $competition->group_stage_best_of);
            $this->assertSame(5, $competition->final_best_of);
            $this->assertSame(ThirdPlaceMode::Shared, $competition->third_place_mode);
        }

        $pair = CompetitionEntry::query()->where('competition_id', $competitions['Dobles']->id)->with('members')->first();
        $this->assertCount(2, $pair->members);

        $this->assertSame(40, Player::query()->count());
        $this->assertSame(0, Player::query()->whereNotNull('category_id')->count());
        $this->assertSame(1, Club::query()->count());
        $this->assertSame(20, Player::query()->whereNull('club_id')->count());

        $playerInManyCompetitions = Player::query()->where('first_name', 'Jugador1')->sole();
        $this->assertSame(6, CompetitionEntryMember::query()->where('player_id', $playerInManyCompetitions->id)->count());
    }

    public function test_is_idempotent_and_reuses_existing_players_and_clubs(): void
    {
        Club::query()->create(['name' => 'Club Ficticio', 'active' => true]);
        $existing = Player::query()->create(['first_name' => 'Jugadór1', 'last_name' => 'PRUEBA']);
        $byId = Player::query()->create(['first_name' => 'Jugador2', 'last_name' => 'Prueba']);

        $this->writeFixture(fn (array $row): array => $row['ref'] === 'p2'
            ? [...$row, 'player_id' => (string) $byId->id]
            : $row);

        $this->runSeeder();
        $this->runSeeder();

        $this->assertSame(1, Tournament::query()->count());
        $this->assertSame(6, Competition::query()->count());
        $this->assertSame(101 + 16, CompetitionEntry::query()->count());
        $this->assertSame(40, Player::query()->count());
        $this->assertSame(1, Club::query()->count());
        $this->assertSame(6, CompetitionEntryMember::query()->where('player_id', $existing->id)->count());
        $this->assertSame(6, CompetitionEntryMember::query()->where('player_id', $byId->id)->count());
        $this->assertNull($existing->fresh()->club_id);
    }

    public function test_rolls_back_when_a_pair_contradicts_existing_registration(): void
    {
        $this->writeFixture();
        $this->runSeeder();

        $entries = file($this->dir.'/entries.csv', FILE_IGNORE_NEW_LINES);
        $entries = str_replace(['dobles,p1,p2', 'dobles,p3,p4'], ['dobles,p1,p3', 'dobles,p2,p4'], $entries);
        file_put_contents($this->dir.'/entries.csv', implode("\n", $entries));

        $this->expectSeederFailure('contradice una pareja');
        $this->assertSame(101 + 16, CompetitionEntry::query()->count());
    }

    public function test_rolls_back_everything_on_ambiguous_player(): void
    {
        Player::query()->create(['first_name' => 'Jugador40', 'last_name' => 'Prueba']);
        Player::query()->create(['first_name' => 'jugador40', 'last_name' => 'prueba']);
        $this->writeFixture();

        $this->expectSeederFailure('coincidencia ambigua');
        $this->assertSame(0, Tournament::query()->count());
        $this->assertSame(0, Club::query()->count());
        $this->assertSame(2, Player::query()->count());
    }

    public function test_rejects_invalid_counts_and_pairs_before_writing(): void
    {
        $this->writeFixture(entries: fn (array $rows): array => array_slice($rows, 1));
        $this->expectSeederFailure('Primera tiene 15 inscripciones');

        $this->writeFixture(entries: fn (array $rows): array => [...array_slice($rows, 0, -1), ['dobles', 'p40', '']]);
        $this->expectSeederFailure('requiere player_ref y partner_ref');

        $this->assertSame(0, Player::query()->count());
    }

    private function runSeeder(): void
    {
        $seeder = new TorneoFinDeAnio2026Seeder;
        $seeder->importPath = $this->dir;
        $seeder->run();
    }

    private function expectSeederFailure(string $message): void
    {
        try {
            $this->runSeeder();
            $this->fail('El seeder debía fallar.');
        } catch (RuntimeException $exception) {
            $this->assertStringContainsString($message, $exception->getMessage());
        }
    }

    /**
     * 40 jugadores ficticios; los primeros aparecen en todas las competencias.
     */
    private function writeFixture(?callable $player = null, ?callable $entries = null): void
    {
        $players = [];
        for ($n = 1; $n <= 40; $n++) {
            $row = [
                'ref' => "p{$n}",
                'first_name' => "Jugador{$n}",
                'last_name' => 'Prueba',
                'club' => $n % 2 === 1 ? 'Club Ficticio' : '',
                'player_id' => '',
                'notes' => '',
            ];
            $players[] = $player ? $player($row) : $row;
        }

        $rows = [];
        foreach (TorneoFinDeAnio2026Seeder::COMPETITIONS as $key => $config) {
            for ($n = 1; $n <= $config['expected']; $n++) {
                $rows[] = $config['type'] === CompetitionType::Doubles
                    ? [$key, 'p'.(2 * $n - 1), 'p'.(2 * $n)]
                    : [$key, "p{$n}", ''];
            }
        }

        $this->writeCsv('players.csv', ['ref', 'first_name', 'last_name', 'club', 'player_id', 'notes'], $players);
        $this->writeCsv('entries.csv', ['competition_key', 'player_ref', 'partner_ref'], $entries ? $entries($rows) : $rows);
    }

    private function writeCsv(string $name, array $header, array $rows): void
    {
        $handle = fopen("{$this->dir}/{$name}", 'w');
        fputcsv($handle, $header, escape: '');
        foreach ($rows as $row) {
            fputcsv($handle, array_values($row), escape: '');
        }
        fclose($handle);
    }
}
