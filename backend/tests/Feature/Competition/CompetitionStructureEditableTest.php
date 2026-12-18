<?php

namespace Tests\Feature\Competition;

use App\Actions\Competition\UpdateCompetitionAction;
use App\Enums\CompetitionFormat;
use App\Enums\GameStatus;
use App\Models\Category;
use App\Models\Game;
use App\Support\Competition\CompetitionEntryGuard;
use App\Support\Competition\CompetitionStructureGuard;
use Illuminate\Validation\ValidationException;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\TestCase;

class CompetitionStructureEditableTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    public function test_competition_without_games_is_editable(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();

        $response = $context->updateCompetitionViaApi($competition, []);

        $response
            ->assertOk()
            ->assertJsonPath('data.is_structure_editable', true)
            ->assertJsonPath('data.structure_lock_reason', null);
    }

    public function test_competition_with_only_pending_games_is_editable(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(2);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players);
        $context->generateRoundRobin($group)->assertCreated();

        $response = $context->updateCompetitionViaApi($competition, [
            'group_stage_best_of' => 7,
        ]);

        $response
            ->assertOk()
            ->assertJsonPath('data.is_structure_editable', true)
            ->assertJsonPath('data.structure_lock_reason', null)
            ->assertJsonPath('data.group_stage_best_of', 7);
    }

    public function test_competition_with_groups_and_pending_fixture_is_editable(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(2);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players);
        $context->generateRoundRobin($group)->assertCreated();

        $response = $context->registerPlayerViaApi($competition, $context->createPlayers(1)[0]);

        $response
            ->assertCreated();

        $showResponse = $this->getJson($context->apiUrl("competitions/{$competition->id}"));

        $showResponse
            ->assertOk()
            ->assertJsonPath('data.is_structure_editable', true)
            ->assertJsonPath('data.structure_lock_reason', null);
    }

    public function test_competition_with_finished_byes_and_pending_real_games_is_editable(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $players = $context->createPlayers(3);
        $context->registerPlayers($competition, $players);

        $context->createBracket($competition)->assertCreated();

        $this->assertTrue(
            Game::query()
                ->where('competition_id', $competition->id)
                ->where('is_bye', true)
                ->where('status', GameStatus::Finished)
                ->exists()
        );

        $this->assertTrue(
            Game::query()
                ->where('competition_id', $competition->id)
                ->where(function ($query): void {
                    $query->where('is_bye', false)->orWhereNull('is_bye');
                })
                ->where('status', GameStatus::Pending)
                ->exists()
        );

        $response = $this->getJson($context->apiUrl("competitions/{$competition->id}"));

        $response
            ->assertOk()
            ->assertJsonPath('data.is_structure_editable', true)
            ->assertJsonPath('data.structure_lock_reason', null)
            ->assertJsonPath('data.is_registrations_editable', false)
            ->assertJsonPath('data.registrations_lock_reason', CompetitionEntryGuard::LOCK_MESSAGE);
    }

    public function test_competition_with_bye_game_in_progress_does_not_block_structure(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createKnockoutDirectCompetition();
        $players = $context->createPlayers(3);
        $context->registerPlayers($competition, $players);
        $context->createBracket($competition)->assertCreated();

        $byeGame = Game::query()
            ->where('competition_id', $competition->id)
            ->where('is_bye', true)
            ->firstOrFail();
        $byeGame->update(['status' => GameStatus::InProgress]);

        $this->assertTrue(CompetitionStructureGuard::isStructureEditable($competition->fresh()));

        $response = $this->getJson($context->apiUrl("competitions/{$competition->id}"));

        $response
            ->assertOk()
            ->assertJsonPath('data.is_structure_editable', true)
            ->assertJsonPath('data.structure_lock_reason', null);
    }

    public function test_competition_with_in_progress_non_bye_game_is_locked(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createPendingSinglesGame();

        $context->recordSet($setup['game'], setNumber: 1, player1Score: 11, player2Score: 5)
            ->assertOk();

        $response = $this->getJson($context->apiUrl("competitions/{$setup['competition']->id}"));

        $response
            ->assertOk()
            ->assertJsonPath('data.is_structure_editable', false)
            ->assertJsonPath('data.structure_lock_reason', CompetitionStructureGuard::LOCK_MESSAGE)
            ->assertJsonPath('data.is_registrations_editable', true)
            ->assertJsonPath('data.registrations_lock_reason', null);

        $registerResponse = $context->registerPlayerViaApi(
            $setup['competition'],
            $context->createPlayers(1)[0],
        );

        $registerResponse->assertCreated();
    }

    public function test_competition_with_finished_non_bye_game_is_locked(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createPendingSinglesGame();

        $context->finishGame($setup['game'], $setup['playerOne'])->assertOk();

        $response = $this->getJson($context->apiUrl("competitions/{$setup['competition']->id}"));

        $response
            ->assertOk()
            ->assertJsonPath('data.is_structure_editable', false)
            ->assertJsonPath('data.structure_lock_reason', CompetitionStructureGuard::LOCK_MESSAGE);
    }

    public function test_name_remains_editable_with_current_category_when_structure_is_locked(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createPendingSinglesGame();
        $context->finishGame($setup['game'], $setup['playerOne'])->assertOk();
        $categoryId = $setup['competition']->category_id;

        $response = $context->updateCompetitionViaApi($setup['competition'], [
            'name' => 'Nombre actualizado',
            'category_id' => $categoryId,
        ]);

        $response
            ->assertOk()
            ->assertJsonPath('data.name', 'Nombre actualizado')
            ->assertJsonPath('data.category_id', $categoryId)
            ->assertJsonPath('data.is_structure_editable', false);
    }

    public function test_blocks_structural_field_updates_when_structure_is_locked(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createPendingSinglesGame();
        $context->finishGame($setup['game'], $setup['playerOne'])->assertOk();

        $response = $context->updateCompetitionViaApi($setup['competition'], [
            'format' => CompetitionFormat::KnockoutDirect->value,
        ]);

        $response
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['format'])
            ->assertJsonPath('errors.format.0', CompetitionStructureGuard::LOCK_MESSAGE);
    }

    public function test_action_rejects_structural_changes_validated_before_the_activity_started(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createPendingSinglesGame();
        $context->finishGame($setup['game'], $setup['playerOne'])->assertOk();
        $competition = $setup['competition']->fresh();

        try {
            app(UpdateCompetitionAction::class)($competition, [
                'name' => 'Nombre actualizado',
                'category_id' => Category::query()->where('slug', 'segunda')->value('id'),
                'points_per_set' => 21,
                'group_stage_best_of' => $competition->group_stage_best_of,
            ]);
            $this->fail('La Action debía rechazar el cambio estructural.');
        } catch (ValidationException $exception) {
            $this->assertSame([
                'category_id' => [CompetitionStructureGuard::LOCK_MESSAGE],
                'points_per_set' => [CompetitionStructureGuard::LOCK_MESSAGE],
            ], $exception->errors());
        }

        $this->assertSame($competition->name, $competition->fresh()->name);
        $this->assertSame($competition->category_id, $competition->fresh()->category_id);
    }

    public function test_action_accepts_unchanged_structural_fields_after_the_activity_started(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createPendingSinglesGame();
        $context->finishGame($setup['game'], $setup['playerOne'])->assertOk();
        $competition = $setup['competition']->fresh();

        $updated = app(UpdateCompetitionAction::class)($competition, [
            'name' => 'Nombre actualizado',
            'category_id' => $competition->category_id,
            'format' => $competition->format->value,
            'points_per_set' => $competition->points_per_set,
        ]);

        $this->assertSame('Nombre actualizado', $updated->name);
    }
}
