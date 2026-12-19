<?php

namespace Tests\Feature\Registration;

use App\Enums\GameStatus;
use App\Enums\TournamentStatus;
use App\Models\CompetitionEntry;
use App\Support\Competition\CompetitionEntryGuard;
use App\Support\Competition\CompetitionStructureGuard;
use PHPUnit\Framework\Attributes\DataProvider;
use Spatie\Activitylog\Models\Activity;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\TestCase;

class DeleteRegistrationTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    private function url(CompetitionEntry $entry): string
    {
        return "/api/v1/competitions/{$entry->competition_id}/registrations/{$entry->id}";
    }

    public static function sizes(): array
    {
        return ['singles' => [1], 'dobles' => [2], 'equipo' => [4]];
    }

    #[DataProvider('sizes')]
    public function test_deletes_whole_registration_and_audits_members(int $size): void
    {
        $context = $this->tournamentContext();
        $players = $context->createPlayers($size);
        foreach ($players as $player) {
            $player->refresh();
        }
        $ids = array_column($players, 'id');
        $entry = match ($size) {
            1 => $context->registerPlayer($context->createCompetition(), $players[0]),
            2 => $context->registerPair($context->createDoublesCompetition(), ...$players),
            4 => $context->registerTeam($context->createTeamCompetition(), 'Sur', $ids),
        };
        $members = $entry->members;
        $this->assertCount($size, $members);

        $this->deleteJson($this->url($entry), [], $this->authHeaders())->assertNoContent();

        $this->assertModelMissing($entry);
        foreach ($members as $member) {
            $this->assertModelMissing($member);
        }
        foreach ($players as $player) {
            $this->assertSame($player->getRawOriginal(), $player->fresh()->getRawOriginal());
        }
        $audit = Activity::where('description', 'registration.deleted')->sole();
        $this->assertSame('registrations', $audit->log_name);
        $this->assertTrue($audit->subject->is($entry->competition));
        $this->assertSame($entry->id, $audit->properties['old']['competition_entry_id']);
        $this->assertSame($ids, array_column($audit->properties['old']['members'], 'player_id'));
    }

    public function test_checked_in_player_can_register_again_and_other_entries_are_isolated(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        [$player] = $context->createPlayers(1);
        $entry = $context->registerPlayer($competition, $player);
        $entry->members()->update(['checked_in_at' => now()]);
        $sameTournament = $context->createDoublesCompetition();
        $sameTournament->update(['tournament_id' => $competition->tournament_id]);
        $other = $context->registerPlayer($context->createCompetition(), $player);
        $this->withHeaders($this->authHeaders());

        foreach ([$sameTournament->id, $other->competition_id] as $id) {
            $this->deleteJson("/api/v1/competitions/{$id}/registrations/{$entry->id}")->assertNotFound();
        }
        $this->deleteJson($this->url($entry))->assertNoContent();
        $this->deleteJson($this->url($entry))->assertNotFound();
        $this->assertModelExists($other);
        $this->assertSame($player->id, $other->singlesPlayerId());
        $context->registerPlayerViaApi($competition, $player)->assertCreated();
        $this->assertFalse($competition->entries()->sole()->members()->sole()->isCheckedIn());
    }

    public function test_requires_management_permission(): void
    {
        $context = $this->tournamentContext();
        $entry = $context->registerPlayer($context->createCompetition(), $context->createPlayers(1)[0]);
        $this->deleteJson($this->url($entry), [], $this->authHeaders(['player']))->assertForbidden();
        $this->assertModelExists($entry);
    }

    public static function locks(): array
    {
        return [
            ['group', 'entry'],
            ['pending', 'entry'],
            ['started', 'competition'],
            ['finished', 'competition'],
            ['bracket', 'competition'],
            ['closed', 'tournament'],
        ];
    }

    #[DataProvider('locks')]
    public function test_rejects_locked_registration_without_deleting_or_auditing(string $lock, string $field): void
    {
        $context = $this->tournamentContext();
        $competition = $lock === 'bracket' ? $context->createKnockoutDirectCompetition() : $context->createCompetition();
        $players = $context->createPlayers(4);
        $context->registerPlayers($competition, $players);
        $entry = $competition->entries()->oldest('id')->firstOrFail();
        $member = $entry->members()->sole();
        match ($lock) {
            'group' => $context->assignPlayersToGroup($context->createGroup($competition), [$players[0]]),
            'pending' => $context->persistGame($competition, $players[0], $players[1]),
            'started', 'finished' => $context->persistGame($competition, $players[1], $players[2])
                ->update(['status' => $lock === 'started' ? GameStatus::InProgress : GameStatus::Finished]),
            'bracket' => $context->createBracket($competition)->assertCreated(),
            'closed' => $competition->tournament->update(['status' => TournamentStatus::Finished]),
        };

        $response = $this->deleteJson($this->url($entry), [], $this->authHeaders())
            ->assertUnprocessable()->assertJsonValidationErrors($field);
        if ($field === 'competition') {
            $response->assertJsonPath('errors.competition.0', $lock === 'bracket'
                ? CompetitionEntryGuard::LOCK_MESSAGE : CompetitionStructureGuard::LOCK_MESSAGE);
        }
        $this->assertModelExists($entry);
        $this->assertModelExists($member);
        $this->assertDatabaseMissing('activity_log', ['description' => 'registration.deleted']);
    }
}
