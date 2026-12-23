<?php

namespace Tests\Unit\Bracket;

use App\Enums\GameStatus;
use App\Enums\TeamTieStatus;
use App\Models\Game;
use App\Models\TeamTie;
use App\Support\Game\GameResultCorrectionGuard;
use App\Support\TeamTie\TeamTieBracketCorrectionGuard;
use Illuminate\Validation\ValidationException;
use Tests\TestCase;

/**
 * Etapa 2B.2c: un cambio de ganador que alcanzaría un BYE posterior se
 * rechaza con un mensaje explícito; sin cambio de ganador no se valida nada.
 */
class BracketByeCorrectionGuardTest extends TestCase
{
    private const MESSAGE = 'No se puede corregir el resultado porque cambiaría el ganador que ya avanzó por BYE a la ronda siguiente. La llave todavía no admite propagar esa corrección.';

    public function test_game_guard_rejects_a_winner_change_into_a_bye(): void
    {
        $bye = new Game(['entry1_id' => 10, 'entry2_id' => null, 'winner_entry_id' => 10, 'is_bye' => true, 'status' => GameStatus::Finished]);

        try {
            app(GameResultCorrectionGuard::class)->assertPropagationsSafe([
                ['destination' => $bye, 'slot' => 'entry2_id', 'oldParticipantId' => 10, 'newParticipantId' => 11, 'context' => 'next_round'],
            ]);
            $this->fail('Se esperaba una ValidationException.');
        } catch (ValidationException $exception) {
            $this->assertSame(['dependent_game' => [self::MESSAGE]], $exception->errors());
        }
    }

    public function test_game_guard_accepts_a_bye_destination_when_the_winner_does_not_change(): void
    {
        $bye = new Game(['entry1_id' => 10, 'entry2_id' => null, 'winner_entry_id' => 10, 'is_bye' => true, 'status' => GameStatus::Finished]);

        app(GameResultCorrectionGuard::class)->assertPropagationsSafe([
            ['destination' => $bye, 'slot' => 'entry1_id', 'oldParticipantId' => 10, 'newParticipantId' => 10, 'context' => 'next_round'],
        ]);

        $this->addToAssertionCount(1);
    }

    public function test_team_tie_guard_rejects_a_winner_change_into_a_bye(): void
    {
        $bye = new TeamTie(['entry1_id' => 10, 'entry2_id' => null, 'winner_entry_id' => 10, 'is_bye' => true, 'status' => TeamTieStatus::Finished]);

        try {
            app(TeamTieBracketCorrectionGuard::class)->assertPropagationsSafe([
                ['destination' => $bye, 'slot' => 'entry1_id', 'oldParticipantId' => 10, 'newParticipantId' => 11, 'context' => 'next_round'],
            ]);
            $this->fail('Se esperaba una ValidationException.');
        } catch (ValidationException $exception) {
            $this->assertSame(['dependent_team_tie' => [self::MESSAGE]], $exception->errors());
        }
    }

    public function test_team_tie_guard_accepts_a_bye_destination_when_the_winner_does_not_change(): void
    {
        $bye = new TeamTie(['entry1_id' => 10, 'entry2_id' => null, 'winner_entry_id' => 10, 'is_bye' => true, 'status' => TeamTieStatus::Finished]);

        app(TeamTieBracketCorrectionGuard::class)->assertPropagationsSafe([
            ['destination' => $bye, 'slot' => 'entry1_id', 'oldParticipantId' => 10, 'newParticipantId' => 10, 'context' => 'next_round'],
        ]);

        $this->addToAssertionCount(1);
    }
}
