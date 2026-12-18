<?php

namespace Tests\Feature\Bracket;

use App\Models\Bracket;
use App\Models\Game;
use App\Models\Player;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

class BracketFlowTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    public function test_creates_bracket_with_automatic_name_when_name_is_omitted(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();

        $response = $context->createBracket($setup['competition']);

        $response
            ->assertCreated()
            ->assertJsonPath('data.name', 'Llave - Singles Test');
    }

    public function test_creates_bracket_with_automatic_name_when_name_is_empty(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();

        $response = $this->postJson(
            $context->apiUrl("competitions/{$setup['competition']->id}/bracket"),
            ['name' => '   ']
        );

        $response
            ->assertCreated()
            ->assertJsonPath('data.name', 'Llave - Singles Test');
    }

    public function test_respects_explicit_custom_name_when_provided(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();

        $response = $this->postJson(
            $context->apiUrl("competitions/{$setup['competition']->id}/bracket"),
            ['name' => 'Mi llave custom']
        );

        $response
            ->assertCreated()
            ->assertJsonPath('data.name', 'Mi llave custom');
    }

    public function test_creates_bracket_from_finished_groups_with_correct_seeding(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();

        $response = $context->createBracket($setup['competition']);

        $response
            ->assertCreated()
            ->assertJsonPath('data.qualifiers_per_group', 2);

        $bracket = Bracket::query()->where('competition_id', $setup['competition']->id)->sole();
        $semifinals = $context->bracketGamesForRound($bracket, 1);

        $this->assertCount(2, $semifinals);
        $this->assertSame('Semifinal', $semifinals[0]->round);
        $this->assertSame('Semifinal', $semifinals[1]->round);

        $this->assertSame($setup['playerOne']->id, $semifinals[0]->singlesPlayer1Id());
        $this->assertSame($setup['playerFour']->id, $semifinals[0]->singlesPlayer2Id());
        $this->assertSame($setup['playerThree']->id, $semifinals[1]->singlesPlayer1Id());
        $this->assertSame($setup['playerTwo']->id, $semifinals[1]->singlesPlayer2Id());
    }

    public function test_shows_existing_bracket_for_competition(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();

        $context->createBracket($setup['competition'])->assertCreated();

        $response = $context->showBracket($setup['competition']);

        $response
            ->assertOk()
            ->assertJsonPath('data.qualifiers_per_group', 2)
            ->assertJsonCount(2, 'data.games');
    }

    public function test_returns_not_found_when_competition_has_no_bracket(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();

        $response = $context->showBracket($competition);

        $response->assertNotFound();
    }

    public function test_uses_competition_qualified_per_group_when_creating_bracket(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();

        $setup['competition']->update(['qualified_per_group' => 1]);
        $setup['competition']->refresh();

        $response = $context->createBracket($setup['competition']);

        $response
            ->assertCreated()
            ->assertJsonPath('data.qualifiers_per_group', 1);

        $bracket = Bracket::query()->where('competition_id', $setup['competition']->id)->sole();
        $this->assertSame(1, $bracket->qualifiers_per_group);

        $finalGames = $context->bracketGamesForRound($bracket, 1);
        $this->assertCount(1, $finalGames);
        $this->assertSame('Final', $finalGames[0]->round);
    }

    public function test_rejects_bracket_when_fewer_than_two_qualifiers(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(2);
        $context->registerPlayers($competition, $players);
        $competition->update(['qualified_per_group' => 1]);
        $competition->refresh();

        $group = $context->createGroupWithPlayers($competition, $players, 'Grupo A');
        $context->generateRoundRobin($group)->assertCreated();

        $game = Game::query()->where('group_id', $group->id)->sole();
        $context->finishGame($game, $players[0])->assertOk();

        $response = $context->createBracket($competition);

        $response
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['qualified_per_group']);

        $this->assertDatabaseCount('brackets', 0);
    }

    public function test_rejects_bracket_when_manual_tie_crosses_cutoff(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition(setsToWin: 3);
        $competition->update(['qualified_per_group' => 2]);
        $competition->refresh();

        $players = $context->createPlayers(3);
        [$playerA, $playerB, $playerC] = $players;
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players, 'Grupo A');
        $context->generateRoundRobin($group)->assertCreated();

        $games = Game::query()->where('group_id', $group->id)->get();
        $balancedSets = [
            [11, 9],
            [11, 9],
            [9, 11],
            [11, 9],
        ];

        $this->playMatch($context, $context->findGameBetween($games, $playerA, $playerB), $playerA, $playerB, $balancedSets);
        $this->playMatch($context, $context->findGameBetween($games, $playerB, $playerC), $playerB, $playerC, $balancedSets);
        $this->playMatch($context, $context->findGameBetween($games, $playerC, $playerA), $playerC, $playerA, $balancedSets);

        $response = $context->createBracket($competition);

        $response
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['qualified_per_group']);

        $this->assertDatabaseCount('brackets', 0);
    }

    public function test_rejects_bracket_when_total_qualifiers_is_not_power_of_two_for_q2(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $players = $context->createPlayers(6);
        $context->registerPlayers($competition, $players);

        // Estado incompatible ya jugado: el primer resultado entra con un grupo.
        // Los otros dos se agregan después, cuando la estructura ya no se puede corregir.
        $firstGroup = $context->createGroupWithPlayers($competition, array_slice($players, 0, 2), 'Grupo A');
        $context->generateRoundRobin($firstGroup)->assertCreated();
        $context->finishGame(Game::query()->where('group_id', $firstGroup->id)->sole(), $players[0])->assertOk();

        foreach ([
            [$context->createGroupWithPlayers($competition, array_slice($players, 2, 2), 'Grupo B'), $players[2]],
            [$context->createGroupWithPlayers($competition, array_slice($players, 4, 2), 'Grupo C'), $players[4]],
        ] as [$group, $winner]) {
            $context->generateRoundRobin($group)->assertCreated();
            $context->finishGame(Game::query()->where('group_id', $group->id)->sole(), $winner)->assertOk();
        }

        $response = $context->createBracket($competition);

        $response
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['qualified_per_group']);

        $this->assertDatabaseCount('brackets', 0);
    }

    public function test_rejects_bracket_when_group_games_are_pending(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase(finishGroupGames: false);

        $groupAGame = Game::query()->where('group_id', $setup['groupA']->id)->sole();
        $context->finishGame($groupAGame, $setup['playerOne'])->assertOk();

        $response = $context->createBracket($setup['competition']);

        $response
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['group']);

        $this->assertDatabaseCount('brackets', 0);
    }

    public function test_rejects_second_bracket_in_same_competition(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();

        $context->createBracket($setup['competition'])
            ->assertCreated();

        $response = $context->createBracket($setup['competition']);

        $response
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['competition']);

        $this->assertDatabaseCount('brackets', 1);
    }

    public function test_generates_next_round_from_current_round_winners(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();

        $context->createBracket($setup['competition'])
            ->assertCreated();

        $bracket = Bracket::query()->where('competition_id', $setup['competition']->id)->sole();
        $semifinals = $context->bracketGamesForRound($bracket, 1);

        $context->finishGame($semifinals[0], $setup['playerOne'])->assertOk();
        $context->finishGame($semifinals[1], $setup['playerThree'])->assertOk();

        $response = $context->generateBracketNextRound($bracket);

        $response->assertCreated();

        $final = $context->bracketGamesForRound($bracket, 2);

        $this->assertCount(1, $final);
        $this->assertSame('Final', $final[0]->round);
        $this->assertSame(1, $final[0]->bracket_match);
        $this->assertSame($setup['playerOne']->id, $final[0]->singlesPlayer1Id());
        $this->assertSame($setup['playerThree']->id, $final[0]->singlesPlayer2Id());
    }

    public function test_rejects_next_round_when_current_round_is_incomplete(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();

        $context->createBracket($setup['competition'])
            ->assertCreated();

        $bracket = Bracket::query()->where('competition_id', $setup['competition']->id)->sole();
        $semifinals = $context->bracketGamesForRound($bracket, 1);

        $context->finishGame($semifinals[0], $setup['playerOne'])->assertOk();

        $response = $context->generateBracketNextRound($bracket);

        $response
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['bracket']);

        $this->assertSame(2, Game::query()->where('bracket_id', $bracket->id)->count());
    }

    public function test_rejects_duplicate_next_round_generation(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();

        $context->createBracket($setup['competition'])
            ->assertCreated();

        $bracket = Bracket::query()->where('competition_id', $setup['competition']->id)->sole();
        $semifinals = $context->bracketGamesForRound($bracket, 1);

        $context->finishGame($semifinals[0], $setup['playerOne'])->assertOk();
        $context->finishGame($semifinals[1], $setup['playerThree'])->assertOk();

        $context->generateBracketNextRound($bracket)->assertCreated();

        $response = $context->generateBracketNextRound($bracket);

        $response
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['bracket']);

        $this->assertSame(3, Game::query()->where('bracket_id', $bracket->id)->count());
    }

    public function test_rejects_next_round_when_final_is_already_finished(): void
    {
        $context = $this->tournamentContext();
        $setup = $context->createFourQualifierGroupPhase();

        $context->createBracket($setup['competition'])
            ->assertCreated();

        $bracket = Bracket::query()->where('competition_id', $setup['competition']->id)->sole();
        $semifinals = $context->bracketGamesForRound($bracket, 1);

        $context->finishGame($semifinals[0], $setup['playerOne'])->assertOk();
        $context->finishGame($semifinals[1], $setup['playerThree'])->assertOk();

        $context->generateBracketNextRound($bracket)->assertCreated();

        $final = $context->bracketGamesForRound($bracket, 2)->sole();
        $context->finishGame($final, $setup['playerOne'])->assertOk();

        $response = $context->generateBracketNextRound($bracket);

        $response
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['bracket']);

        $this->assertSame(3, Game::query()->where('bracket_id', $bracket->id)->count());
    }

    /**
     * @param  array<int, array{int, int}>  $sets
     */
    private function playMatch(
        TournamentTestContext $context,
        Game $game,
        Player $leftPlayer,
        Player $rightPlayer,
        array $sets,
    ): void {
        foreach ($sets as $index => [$leftScore, $rightScore]) {
            $player1IsLeft = (int) $game->singlesPlayer1Id() === $leftPlayer->id;
            $player1Score = $player1IsLeft ? $leftScore : $rightScore;
            $player2Score = $player1IsLeft ? $rightScore : $leftScore;

            $context->recordSet(
                $game,
                setNumber: $index + 1,
                player1Score: $player1Score,
                player2Score: $player2Score,
            )->assertOk();
        }
    }
}
