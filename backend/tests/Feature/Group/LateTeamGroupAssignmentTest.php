<?php

namespace Tests\Feature\Group;

use App\Actions\Group\PersistGroupEntryAction;
use App\Enums\AuditAction;
use App\Enums\GameStatus;
use App\Enums\TeamTieModality;
use App\Enums\TeamTieStatus;
use App\Enums\TournamentStatus;
use App\Models\Bracket;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\CompetitionEntryMember;
use App\Models\Game;
use App\Models\Group;
use App\Models\TeamTie;
use App\Models\TeamTieGame;
use App\Models\TeamTieGameMember;
use App\Support\Competition\CompetitionStructureGuard;
use App\Support\Competition\LateGroupMutationGuard;
use App\Support\Competition\TeamCompetitionSchedulingGuard;
use App\Support\Tournament\TournamentLifecycleGuard;
use Spatie\Activitylog\Models\Activity;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

class LateTeamGroupAssignmentTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    public function test_late_assignment_creates_only_missing_team_ties_with_format_rubbers(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context);

        $context->assignEntryToGroupViaApi($setup['group'], $setup['late_entry'])->assertCreated();

        $teamTies = TeamTie::query()->where('group_id', $setup['group']->id)->get();
        $this->assertSame(6, $teamTies->count());

        $newTeamTies = $teamTies->filter(
            fn (TeamTie $teamTie): bool => in_array((int) $setup['late_entry']->id, [(int) $teamTie->entry1_id, (int) $teamTie->entry2_id], true),
        );
        $this->assertSame(3, $newTeamTies->count());

        $format = $setup['competition']->teamTieFormat()->with('slots')->firstOrFail();
        $expectedSlots = $format->slots->map(fn ($slot): array => [(int) $slot->slot_order, $slot->modality])->all();

        foreach ($newTeamTies as $teamTie) {
            $this->assertSame(TeamTieStatus::Pending, $teamTie->status);
            $this->assertSame((int) $format->id, (int) $teamTie->team_tie_format_id);
            $this->assertSame((int) $format->victories_required, $teamTie->victories_required);
            $this->assertSame($format->name, $teamTie->format_name);
            $this->assertSame(
                $expectedSlots,
                $teamTie->teamTieGames()->get()->map(fn (TeamTieGame $rubber): array => [(int) $rubber->slot_order, $rubber->modality])->all(),
            );
        }

        $this->assertSame(0, Game::query()->where('group_id', $setup['group']->id)->count());
    }

    public function test_late_assignment_preserves_existing_team_ties_rubbers_and_lineups(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context);

        $existing = TeamTie::query()->where('group_id', $setup['group']->id)->orderBy('id')->get();
        $snapshot = $existing->map(fn (TeamTie $teamTie): array => [
            $teamTie->id,
            $teamTie->entry1_id,
            $teamTie->entry2_id,
            $teamTie->group_round,
            $teamTie->group_match,
            $teamTie->teamTieGames()->pluck('game_id')->all(),
        ])->all();

        $rubber = $existing->first()->teamTieGames()->where('modality', TeamTieModality::Singles)->firstOrFail();
        $this->lineupRubber($context, $rubber);
        $lineupBefore = TeamTieGameMember::query()->where('team_tie_game_id', $rubber->id)->orderBy('id')->get(['id', 'player_id', 'side'])->toArray();
        $this->assertCount(2, $lineupBefore);

        $context->assignEntryToGroupViaApi($setup['group'], $setup['late_entry'])->assertCreated();

        $after = TeamTie::query()->whereIn('id', $existing->pluck('id'))->orderBy('id')->get()->map(fn (TeamTie $teamTie): array => [
            $teamTie->id,
            $teamTie->entry1_id,
            $teamTie->entry2_id,
            $teamTie->group_round,
            $teamTie->group_match,
            $teamTie->teamTieGames()->pluck('game_id')->all(),
        ])->all();

        $this->assertSame($snapshot, $after);
        $this->assertSame(
            $lineupBefore,
            TeamTieGameMember::query()->where('team_tie_game_id', $rubber->id)->orderBy('id')->get(['id', 'player_id', 'side'])->toArray(),
        );
    }

    public function test_late_team_ties_use_free_positions_without_collisions(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context, initialTeams: 4, lateTeams: 2);

        foreach ($setup['late_entries'] as $lateEntry) {
            $context->assignEntryToGroupViaApi($setup['group'], $lateEntry)->assertCreated();
        }

        $teamTies = TeamTie::query()->where('group_id', $setup['group']->id)->get();
        $this->assertSame(15, $teamTies->count());

        $positions = $teamTies->map(fn (TeamTie $teamTie): string => "{$teamTie->group_round}:{$teamTie->group_match}");
        $this->assertSame($positions->count(), $positions->unique()->count());
        $this->assertTrue($teamTies->every(fn (TeamTie $teamTie): bool => $teamTie->group_round >= 1 && $teamTie->group_match >= 1));

        $pairs = $teamTies->map(function (TeamTie $teamTie): string {
            $pair = [(int) $teamTie->entry1_id, (int) $teamTie->entry2_id];
            sort($pair);

            return implode('-', $pair);
        });
        $this->assertSame($pairs->count(), $pairs->unique()->count());
    }

    public function test_late_assignment_audits_incremental_generation(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context);
        $lastActivityId = (int) Activity::query()->max('id');

        $context->assignEntryToGroupViaApi($setup['group'], $setup['late_entry'])->assertCreated();

        $activities = Activity::query()->where('id', '>', $lastActivityId)->orderBy('id')->get();
        $this->assertSame(
            [AuditAction::GROUPS_ROUND_ROBIN_GENERATED->value, AuditAction::GROUP_PLAYER_ASSIGNED->value],
            $activities->pluck('description')->all(),
        );

        $generated = $activities->first();
        $this->assertSame('team_tie', data_get($generated->properties, 'summary.schedule_type'));
        $this->assertSame(3, data_get($generated->properties, 'summary.team_ties_created'));
        $this->assertSame(3, data_get($generated->properties, 'summary.existing_team_ties_before'));
        $this->assertSame(6, data_get($generated->properties, 'summary.team_ties_total_after'));
        $this->assertSame(4, data_get($generated->properties, 'summary.teams_assigned'));
    }

    public function test_assignment_to_group_without_team_ties_keeps_manual_generation(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createTeamCompetition(2);
        $entries = $context->registerTeams($competition, 3, 2);
        $group = $context->createGroup($competition);

        foreach ($entries as $entry) {
            $context->assignEntryToGroupViaApi($group, $entry)->assertCreated();
        }

        $this->assertSame(0, TeamTie::query()->where('group_id', $group->id)->count());

        $context->generateTeamRoundRobin($group)->assertCreated()->assertJsonCount(3, 'data');
    }

    public function test_generation_endpoint_is_idempotent_with_complete_fixture(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context);
        $context->assignEntryToGroupViaApi($setup['group'], $setup['late_entry'])->assertCreated();
        $lastActivityId = (int) Activity::query()->max('id');

        $context->generateTeamRoundRobin($setup['group'])->assertCreated()->assertJsonCount(0, 'data');
        $context->generateTeamRoundRobin($setup['group'])->assertCreated()->assertJsonCount(0, 'data');

        $this->assertSame(6, TeamTie::query()->where('group_id', $setup['group']->id)->count());
        $this->assertSame(0, Activity::query()->where('id', '>', $lastActivityId)->count());
    }

    public function test_generation_endpoint_completes_missing_team_ties(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context);
        $this->persistEntryWithoutSync($setup['group'], $setup['late_entry']);
        $existingIds = TeamTie::query()->where('group_id', $setup['group']->id)->pluck('id')->all();

        $response = $context->generateTeamRoundRobin($setup['group'])
            ->assertCreated()
            ->assertJsonCount(3, 'data');

        foreach ($response->json('data') as $teamTie) {
            $this->assertNotContains($teamTie['id'], $existingIds);
        }

        $this->assertSame(6, TeamTie::query()->where('group_id', $setup['group']->id)->count());
        $this->assertSame(
            3,
            data_get(Activity::query()->latest('id')->first()->properties, 'summary.existing_team_ties_before'),
        );
    }

    public function test_inactive_teams_do_not_receive_new_team_ties(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createTeamCompetition(2);
        $entries = $context->registerTeams($competition, 5, 2);
        [$first, $second, $third, $withdrawn, $late] = $entries;
        $group = $context->createGroupWithEntries($competition, [$first, $second, $third, $withdrawn]);

        $this->postJson($context->apiUrl("groups/{$group->id}/player-status"), [
            'competition_entry_id' => $withdrawn->id,
            'status' => 'withdrawn',
            'reason' => 'injury',
        ])->assertCreated();

        $context->generateTeamRoundRobin($group)->assertCreated()->assertJsonCount(3, 'data');
        $context->assignEntryToGroupViaApi($group, $late)->assertCreated();

        $teamTies = TeamTie::query()->where('group_id', $group->id)->get();
        $this->assertSame(6, $teamTies->count());
        $this->assertFalse($teamTies->contains(
            fn (TeamTie $teamTie): bool => in_array((int) $withdrawn->id, [(int) $teamTie->entry1_id, (int) $teamTie->entry2_id], true),
        ));
    }

    public function test_late_assignment_is_rejected_when_a_rubber_is_in_progress(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context);
        $this->startFirstRubber($setup['group']);

        $context->assignEntryToGroupViaApi($setup['group'], $setup['late_entry'])
            ->assertUnprocessable()
            ->assertJsonPath('errors.competition.0', CompetitionStructureGuard::LOCK_MESSAGE);

        $this->assertSame(3, $setup['group']->groupEntries()->count());
        $this->assertSame(3, TeamTie::query()->where('group_id', $setup['group']->id)->count());
    }

    public function test_late_assignment_is_rejected_when_a_rubber_is_finished(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context);
        $this->startFirstRubber($setup['group'], GameStatus::Finished);

        $context->assignEntryToGroupViaApi($setup['group'], $setup['late_entry'])
            ->assertUnprocessable()
            ->assertJsonPath('errors.competition.0', CompetitionStructureGuard::LOCK_MESSAGE);

        $this->assertSame(3, TeamTie::query()->where('group_id', $setup['group']->id)->count());
    }

    public function test_generation_endpoint_does_not_complete_when_a_rubber_has_started(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context);
        $this->persistEntryWithoutSync($setup['group'], $setup['late_entry']);
        $this->startFirstRubber($setup['group']);

        $context->generateTeamRoundRobin($setup['group'])
            ->assertUnprocessable()
            ->assertJsonPath('errors.competition.0', CompetitionStructureGuard::LOCK_MESSAGE);

        $this->assertSame(3, TeamTie::query()->where('group_id', $setup['group']->id)->count());
    }

    public function test_late_assignment_and_completion_are_rejected_with_bracket(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context);
        $this->createBracketRecord($setup['competition']);

        $context->assignEntryToGroupViaApi($setup['group'], $setup['late_entry'])
            ->assertUnprocessable()
            ->assertJsonPath('errors.competition.0', LateGroupMutationGuard::LOCK_MESSAGE);

        $this->persistEntryWithoutSync($setup['group'], $setup['late_entry']);

        $context->generateTeamRoundRobin($setup['group'])
            ->assertUnprocessable()
            ->assertJsonPath('errors.competition.0', LateGroupMutationGuard::LOCK_MESSAGE);

        $this->assertSame(3, TeamTie::query()->where('group_id', $setup['group']->id)->count());
    }

    public function test_late_assignment_and_completion_are_rejected_when_tournament_is_closed(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context);
        $this->persistEntryWithoutSync($setup['group'], $setup['late_entry']);
        $setup['competition']->tournament->update(['status' => TournamentStatus::Finished]);

        $context->generateTeamRoundRobin($setup['group'])
            ->assertUnprocessable()
            ->assertJsonPath('errors.tournament.0', TournamentLifecycleGuard::LOCK_MESSAGE);

        $this->assertSame(3, TeamTie::query()->where('group_id', $setup['group']->id)->count());
    }

    public function test_late_assignment_requires_groups_manage_permission(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context);

        $context->assignEntryToGroupViaApi($setup['group'], $setup['late_entry'], ['referee'])
            ->assertForbidden();

        $this->assertSame(3, TeamTie::query()->where('group_id', $setup['group']->id)->count());
    }

    public function test_completion_rejects_existing_team_ties_with_inconsistent_format(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context);
        TeamTie::query()->where('group_id', $setup['group']->id)->limit(1)->update(['victories_required' => 2]);

        $context->assignEntryToGroupViaApi($setup['group'], $setup['late_entry'])
            ->assertUnprocessable()
            ->assertJsonPath('errors.group.0', TeamCompetitionSchedulingGuard::FORMAT_MISMATCH_MESSAGE);

        $this->assertSame(3, $setup['group']->groupEntries()->count());
        $this->assertSame(3, TeamTie::query()->where('group_id', $setup['group']->id)->count());
    }

    public function test_completion_rejects_existing_team_ties_with_different_slots(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context);
        $this->persistEntryWithoutSync($setup['group'], $setup['late_entry']);

        $teamTie = TeamTie::query()->where('group_id', $setup['group']->id)->firstOrFail();
        $teamTie->teamTieGames()->where('slot_order', 5)->firstOrFail()->delete();

        $context->generateTeamRoundRobin($setup['group'])
            ->assertUnprocessable()
            ->assertJsonPath('errors.group.0', TeamCompetitionSchedulingGuard::FORMAT_MISMATCH_MESSAGE);
    }

    public function test_bracket_generation_is_rejected_with_incomplete_team_fixture(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context);
        $this->finishAllTeamTies($setup['group']);
        $this->persistEntryWithoutSync($setup['group'], $setup['late_entry']);

        $context->createBracket($setup['competition'], qualifiedPerGroup: 2)
            ->assertUnprocessable()
            ->assertJsonPath('errors.group.0', 'El grupo "Grupo A" no tiene el round-robin completo.');

        $this->assertSame(0, Bracket::query()->where('competition_id', $setup['competition']->id)->count());
    }

    public function test_competition_status_reports_missing_team_ties(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context);
        $this->finishAllTeamTies($setup['group']);

        $this->getJson($context->apiUrl("competitions/{$setup['competition']->id}"))
            ->assertOk()
            ->assertJsonPath('data.status_summary.code', 'ready_for_bracket');

        $this->persistEntryWithoutSync($setup['group'], $setup['late_entry']);

        $this->getJson($context->apiUrl("competitions/{$setup['competition']->id}"))
            ->assertOk()
            ->assertJsonPath('data.status_summary.code', 'group_stage_pending')
            ->assertJsonPath('data.status_summary.description', 'Hay grupos configurados, pero faltan enfrentamientos por generar.')
            ->assertJsonPath('data.status_summary.next_action', 'Generar enfrentamientos de grupo');
    }

    public function test_competition_status_stays_in_progress_after_late_assignment(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context);

        $context->assignEntryToGroupViaApi($setup['group'], $setup['late_entry'])->assertCreated();

        $this->getJson($context->apiUrl("competitions/{$setup['competition']->id}"))
            ->assertOk()
            ->assertJsonPath('data.status_summary.code', 'group_stage_in_progress');
    }

    public function test_late_team_tie_print_payload_includes_format_rubbers(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createGroupWithFixtureAndLateTeam($context);
        $context->assignEntryToGroupViaApi($setup['group'], $setup['late_entry'])->assertCreated();

        $lateTeamTie = TeamTie::query()
            ->where('group_id', $setup['group']->id)
            ->where(fn ($query) => $query
                ->where('entry1_id', $setup['late_entry']->id)
                ->orWhere('entry2_id', $setup['late_entry']->id))
            ->orderBy('id')
            ->firstOrFail();

        $this->getJson($context->apiUrl("team-ties/{$lateTeamTie->id}/print"))
            ->assertOk()
            ->assertJsonPath('data.team_tie.id', $lateTeamTie->id)
            ->assertJsonPath('data.team_tie.context_label', "Grupo A · Ronda {$lateTeamTie->group_round}")
            ->assertJsonPath('data.team_tie.victories_required', 3)
            ->assertJsonPath('data.format.slots_count', 5)
            ->assertJsonCount(5, 'data.rubbers');
    }

    /**
     * @return array{competition: Competition, group: Group, entries: list<CompetitionEntry>, late_entry: CompetitionEntry, late_entries: list<CompetitionEntry>}
     */
    private function createGroupWithFixtureAndLateTeam(
        TournamentTestContext $context,
        int $initialTeams = 3,
        int $lateTeams = 1,
    ): array {
        $competition = $context->createTeamCompetition(2);
        $entries = $context->registerTeams($competition, $initialTeams + $lateTeams, 2);
        $initialEntries = array_slice($entries, 0, $initialTeams);
        $lateEntries = array_slice($entries, $initialTeams);
        $group = $context->createGroupWithEntries($competition, $initialEntries);

        $context->generateTeamRoundRobin($group)->assertCreated();

        return [
            'competition' => $competition->fresh(['tournament']),
            'group' => $group->fresh(),
            'entries' => $initialEntries,
            'late_entry' => $lateEntries[0],
            'late_entries' => $lateEntries,
        ];
    }

    /**
     * Simula un grupo con fixture incompleto (asignación sin sincronizar).
     */
    private function persistEntryWithoutSync(Group $group, CompetitionEntry $entry): void
    {
        app(PersistGroupEntryAction::class)($group->fresh(), $entry);
    }

    private function startFirstRubber(Group $group, GameStatus $status = GameStatus::InProgress): void
    {
        $teamTie = TeamTie::query()->where('group_id', $group->id)->orderBy('id')->firstOrFail();
        $rubber = $teamTie->teamTieGames()->orderBy('slot_order')->firstOrFail();

        Game::query()->whereKey($rubber->game_id)->update(['status' => $status]);
    }

    private function finishAllTeamTies(Group $group): void
    {
        foreach (TeamTie::query()->where('group_id', $group->id)->get() as $teamTie) {
            Game::query()
                ->whereIn('id', $teamTie->teamTieGames()->pluck('game_id'))
                ->update(['status' => GameStatus::Finished, 'winner_entry_id' => $teamTie->entry1_id, 'finished_at' => now()]);

            $teamTie->update([
                'status' => TeamTieStatus::Finished,
                'winner_entry_id' => $teamTie->entry1_id,
                'finished_at' => now(),
            ]);
        }
    }

    private function createBracketRecord(Competition $competition): void
    {
        Bracket::query()->create([
            'competition_id' => $competition->id,
            'name' => 'Eliminatoria',
            'qualifiers_per_group' => 2,
            'bracket_size' => 4,
            'byes_count' => 0,
        ]);
    }

    private function lineupRubber(TournamentTestContext $context, TeamTieGame $rubber): void
    {
        $teamTie = $rubber->teamTie()->firstOrFail();

        $context->setTeamTieGameLineup($rubber, [
            'entry1_player_ids' => $this->playerIds((int) $teamTie->entry1_id),
            'entry2_player_ids' => $this->playerIds((int) $teamTie->entry2_id),
        ])->assertOk();
    }

    /**
     * @return list<int>
     */
    private function playerIds(int $entryId): array
    {
        return CompetitionEntryMember::query()
            ->where('competition_entry_id', $entryId)
            ->orderBy('member_order')
            ->limit(1)
            ->pluck('player_id')
            ->map(fn ($id): int => (int) $id)
            ->all();
    }
}
