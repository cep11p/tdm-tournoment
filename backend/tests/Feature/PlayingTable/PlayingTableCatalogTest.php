<?php

namespace Tests\Feature\PlayingTable;

use App\Models\PlayingTable;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\Schema;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\TestCase;

class PlayingTableCatalogTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    public function test_playing_table_belongs_to_tournament_and_tournament_has_many_tables(): void
    {
        $tournament = $this->tournamentContext()->createTournament();

        $first = PlayingTable::factory()->create([
            'tournament_id' => $tournament->id,
            'number' => 1,
            'sort_order' => 1,
        ]);
        $second = PlayingTable::factory()->create([
            'tournament_id' => $tournament->id,
            'number' => 2,
            'sort_order' => 2,
        ]);

        $this->assertTrue($first->tournament->is($tournament));
        $this->assertSame(
            [$first->id, $second->id],
            $tournament->playingTables()->pluck('id')->all(),
        );
    }

    public function test_number_is_unique_within_the_same_tournament(): void
    {
        $tournament = $this->tournamentContext()->createTournament();

        PlayingTable::factory()->create([
            'tournament_id' => $tournament->id,
            'number' => 1,
            'sort_order' => 1,
        ]);

        $this->expectException(UniqueConstraintViolationException::class);

        PlayingTable::factory()->create([
            'tournament_id' => $tournament->id,
            'number' => 1,
            'sort_order' => 2,
        ]);
    }

    public function test_same_number_is_allowed_on_different_tournaments(): void
    {
        $context = $this->tournamentContext();
        $firstTournament = $context->createTournament(['name' => 'Torneo A']);
        $secondTournament = $context->createTournament(['name' => 'Torneo B']);

        $first = PlayingTable::factory()->create([
            'tournament_id' => $firstTournament->id,
            'number' => 1,
            'sort_order' => 1,
        ]);
        $second = PlayingTable::factory()->create([
            'tournament_id' => $secondTournament->id,
            'number' => 1,
            'sort_order' => 1,
        ]);

        $this->assertSame(1, $first->number);
        $this->assertSame(1, $second->number);
        $this->assertNotSame($first->tournament_id, $second->tournament_id);
    }

    public function test_display_name_uses_name_when_present_and_falls_back_to_mesa_number(): void
    {
        $tournament = $this->tournamentContext()->createTournament();

        $numbered = PlayingTable::factory()->create([
            'tournament_id' => $tournament->id,
            'number' => 2,
            'name' => null,
            'sort_order' => 2,
        ]);
        $named = PlayingTable::factory()->named('Mesa Central')->create([
            'tournament_id' => $tournament->id,
            'number' => 3,
            'sort_order' => 3,
        ]);

        $this->assertSame('Mesa 2', $numbered->displayName());
        $this->assertSame('Mesa Central', $named->displayName());
    }

    public function test_tables_are_assigned_to_groups_not_to_games(): void
    {
        $this->assertFalse(Schema::hasColumn('games', 'playing_table_id'));
        $this->assertFalse(Schema::hasColumn('team_ties', 'playing_table_id'));
        $this->assertTrue(Schema::hasColumn('groups', 'playing_table_id'));
    }

    public function test_playing_tables_are_ordered_by_sort_order_then_number(): void
    {
        $tournament = $this->tournamentContext()->createTournament();

        PlayingTable::factory()->create([
            'tournament_id' => $tournament->id,
            'number' => 3,
            'sort_order' => 2,
        ]);
        PlayingTable::factory()->create([
            'tournament_id' => $tournament->id,
            'number' => 1,
            'sort_order' => 2,
        ]);
        PlayingTable::factory()->create([
            'tournament_id' => $tournament->id,
            'number' => 2,
            'sort_order' => 1,
        ]);

        $this->assertSame(
            [2, 1, 3],
            $tournament->playingTables()->pluck('number')->all(),
        );
    }
}
