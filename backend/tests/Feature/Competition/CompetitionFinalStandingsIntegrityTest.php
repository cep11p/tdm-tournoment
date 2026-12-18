<?php

namespace Tests\Feature\Competition;

use App\Enums\CompetitionFinalStandingSource;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\CompetitionFinalStanding;
use App\Models\Game;
use App\Support\Competition\CompetitionEntryGuard;
use App\Support\Competition\CompetitionStatusResolver;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

class CompetitionFinalStandingsIntegrityTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    public function test_completed_singles_rejects_individual_and_bulk_registration(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->completedSingles($context);
        $entriesBefore = $competition->entries()->count();
        $rowsBefore = $this->signature($competition);
        [$late, $lateBulk] = $context->createPlayers(2);

        $context->registerPlayerViaApi($competition, $late)
            ->assertUnprocessable()
            ->assertJsonPath('errors.competition.0', CompetitionEntryGuard::LOCK_MESSAGE);

        $this->postJson($context->apiUrl("competitions/{$competition->id}/registrations/bulk"), [
            'player_ids' => [$late->id, $lateBulk->id],
        ])
            ->assertUnprocessable()
            ->assertJsonPath('errors.competition.0', CompetitionEntryGuard::LOCK_MESSAGE);

        $this->assertSame($entriesBefore, $competition->entries()->count());
        $this->assertSame($rowsBefore, $this->signature($competition));
    }

    public function test_completed_doubles_rejects_registration(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createDoublesKnockoutDirectCompetition();
        $players = $context->createPlayers(4);
        $context->registerPairs($competition, [
            [$players[0], $players[1]],
            [$players[2], $players[3]],
        ]);
        $context->completeDoublesCompetitionThroughFinal($competition);
        $this->assertCompleted($competition);
        $rowsBefore = $this->signature($competition);
        [$late1, $late2] = $context->createPlayers(2);

        $context->registerPairViaApi($competition, $late1, $late2)
            ->assertUnprocessable()
            ->assertJsonPath('errors.competition.0', CompetitionEntryGuard::LOCK_MESSAGE);

        $this->assertSame(2, $competition->entries()->count());
        $this->assertSame($rowsBefore, $this->signature($competition));
    }

    public function test_player_in_a_final_standing_cannot_be_deleted(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->completedSingles($context);
        $champion = CompetitionFinalStanding::query()
            ->where('competition_id', $competition->id)
            ->where('position', 1)
            ->sole()
            ->entry
            ->singlesPlayer();
        $rowsBefore = $this->signature($competition);

        $this->deleteJson("/api/v1/players/{$champion->id}")
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['player']);

        $this->assertDatabaseHas('players', ['id' => $champion->id]);
        $this->assertSame($rowsBefore, $this->signature($competition));
    }

    public function test_entry_with_a_final_standing_cannot_be_deleted_directly(): void
    {
        $context = $this->tournamentContext();
        $competition = $this->completedSingles($context);
        $champion = CompetitionFinalStanding::query()
            ->where('competition_id', $competition->id)
            ->where('position', 1)
            ->sole();
        $rowsBefore = $this->signature($competition);

        $this->assertDeleteRejected(fn () => CompetitionEntry::query()->whereKey($champion->competition_entry_id)->delete());

        $this->assertDatabaseHas('competition_entries', ['id' => $champion->competition_entry_id]);
        $this->assertSame($rowsBefore, $this->signature($competition));
    }

    public function test_not_in_draw_entry_with_a_final_standing_cannot_be_deleted_directly(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $players = $context->createPlayers(5);
        $context->registerPlayers($competition, array_slice($players, 0, 4));
        $context->createBracket($competition)->assertCreated();
        $outOfDraw = $context->attachSinglesEntry($competition, $players[4]);
        $context->completeCompetitionThroughFinal($competition);
        $this->assertCompleted($competition);

        $row = CompetitionFinalStanding::query()
            ->where('competition_entry_id', $outOfDraw->id)
            ->sole();
        $this->assertSame(CompetitionFinalStandingSource::NotInDraw, $row->source);
        $this->assertFalse(Game::query()
            ->where('entry1_id', $outOfDraw->id)
            ->orWhere('entry2_id', $outOfDraw->id)
            ->exists());
        $rowsBefore = $this->signature($competition);

        $this->assertDeleteRejected(fn () => $outOfDraw->delete());

        $this->assertDatabaseHas('competition_entries', ['id' => $outOfDraw->id]);
        $this->assertSame($rowsBefore, $this->signature($competition));
    }

    public function test_completed_competition_with_a_final_standing_cannot_be_deleted(): void
    {
        $this->skipOnSqlite();

        $context = $this->tournamentContext();
        $competition = $this->completedSingles($context);
        $rowsBefore = $this->signature($competition);

        $this->assertDeleteRejected(fn () => $competition->delete());

        $this->assertDatabaseHas('competitions', ['id' => $competition->id]);
        $this->assertSame($rowsBefore, $this->signature($competition));
    }

    public function test_final_standing_alone_blocks_competition_deletion(): void
    {
        $this->skipOnSqlite();

        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $context->registerPlayers($competition, $context->createPlayers(2));

        foreach ($competition->entries()->orderBy('id')->get() as $index => $entry) {
            CompetitionFinalStanding::query()->create([
                'competition_id' => $competition->id,
                'competition_entry_id' => $entry->id,
                'position' => $index + 1,
                'position_range_end' => $index + 1,
                'source' => CompetitionFinalStandingSource::Final,
                'display_name_snapshot' => 'Fila '.($index + 1),
            ]);
        }

        $this->assertSame(0, Game::query()->where('competition_id', $competition->id)->count());

        $this->assertDeleteRejected(fn () => $competition->delete());

        $this->assertDatabaseHas('competitions', ['id' => $competition->id]);
        $this->assertSame(2, $competition->entries()->count());
        $this->assertSame(2, $competition->finalStandings()->count());
    }

    /**
     * SQLite resuelve las cascadas de la competencia antes de evaluar RESTRICT
     * y permite el borrado; MariaDB lo rechaza. Se ejecuta contra MariaDB.
     */
    private function skipOnSqlite(): void
    {
        if (DB::getDriverName() === 'sqlite') {
            $this->markTestSkipped('El rechazo del borrado de la competencia se verifica en MariaDB.');
        }
    }

    private function completedSingles(TournamentTestContext $context): Competition
    {
        $competition = $context->createKnockoutDirectCompetition();
        $context->registerPlayers($competition, $context->createPlayers(4));
        $context->completeCompetitionThroughFinal($competition);
        $this->assertCompleted($competition);

        return $competition->fresh();
    }

    private function assertCompleted(Competition $competition): void
    {
        $this->assertSame('completed', CompetitionStatusResolver::resolve($competition->fresh())['code']);
        $this->assertGreaterThan(0, $competition->finalStandings()->count());
    }

    private function assertDeleteRejected(callable $delete): void
    {
        try {
            $delete();
        } catch (QueryException) {
            return;
        }

        $this->fail('La base de datos permitió eliminar datos con clasificación final persistida.');
    }

    /**
     * @return list<array{int, int, int, string}>
     */
    private function signature(Competition $competition): array
    {
        return CompetitionFinalStanding::query()
            ->where('competition_id', $competition->id)
            ->orderBy('competition_entry_id')
            ->get()
            ->map(fn (CompetitionFinalStanding $row): array => [
                (int) $row->competition_entry_id,
                (int) $row->position,
                (int) $row->position_range_end,
                $row->source->value,
            ])
            ->all();
    }
}
