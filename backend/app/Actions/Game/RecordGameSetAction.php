<?php

namespace App\Actions\Game;

use App\Actions\Competition\ConsolidateCompetitionOutcomeAction;
use App\Actions\TeamTie\RecalculateTeamTieOutcomeAction;
use App\Data\Audit\AuditEntry;
use App\Enums\AuditAction;
use App\Enums\CompetitionType;
use App\Enums\GameStatus;
use App\Models\Game;
use App\Models\Group;
use App\Support\Audit\AuditContextBuilder;
use App\Support\Audit\AuditLogger;
use App\Support\Competition\CompetitionEntryDisplayName;
use App\Support\Competition\CompetitionStructureGuard;
use App\Support\Game\GameEntryInvariantGuard;
use App\Support\Game\GameSetScoreValidator;
use App\Support\Group\GroupCheckInExceptionSetGuard;
use App\Support\PlayingTable\TableAllocationScheduler;
use App\Support\TeamTie\TeamTieGameLineupCompleteGuard;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class RecordGameSetAction
{
    public function __construct(
        private readonly AuditLogger $auditLogger,
        private readonly GameSetScoreValidator $scoreValidator,
        private readonly RecalculateTeamTieOutcomeAction $recalculateTeamTieOutcome,
        private readonly ConsolidateCompetitionOutcomeAction $consolidateOutcome,
    ) {}

    public function __invoke(Game $game, array $payload): Game
    {
        $groupId = $game->group_id !== null ? (int) $game->group_id : null;

        // Reintenta 1020: la vista consistente se abre al leer relaciones del
        // Game, antes de bloquear TeamTieGame. Si la alineación confirma
        // integrantes mientras esta carga espera ese lock, MariaDB responde
        // 1020 al leer team_tie_game_members. El reintento abre una vista nueva.
        return DB::transaction(function () use ($game, $groupId, $payload): Game {
            // Locks: Group (compartido) → Game → TeamTieGame → integrantes de
            // alineación (SPORT-03) → integrantes de inscripción (compartido, en
            // el guard de la regla 7) → escritura → TeamTie. El grupo se toma
            // antes del partido, en el orden global Group → Game, para leer la
            // habilitación excepcional confirmada: habilitar o revocar (lock
            // exclusivo del grupo) termina antes o espera a esta carga.
            // games.group_id no cambia nunca. TeamTieGame se bloquea después
            // del Game y antes del TeamTie, compatible con la alineación
            // (solo TeamTieGame) y con la regeneración (Games → TeamTies →
            // TeamTieGames → integrantes).
            $lockedGroup = $groupId !== null
                ? Group::query()->whereKey($groupId)->sharedLock()->first()
                : null;

            $game = Game::query()
                ->with(['competition.tournament', 'sets', 'teamTieGame'])
                ->lockForUpdate()
                ->findOrFail($game->id);

            TournamentLifecycleGuard::ensureMutableForGame($game);

            if ($game->is_bye) {
                throw ValidationException::withMessages([
                    'game' => ['No se pueden registrar sets en un partido con BYE.'],
                ]);
            }

            if ($game->status === GameStatus::Finished) {
                throw ValidationException::withMessages([
                    'game' => ['El partido ya finalizó.'],
                ]);
            }

            if ($game->status === GameStatus::NotNeeded) {
                throw ValidationException::withMessages([
                    'game' => ['Este partido ya no es necesario para el enfrentamiento.'],
                ]);
            }

            // SPORT-03: antes de cualquier escritura. Singles y dobles
            // independientes no tienen TeamTieGame y la guarda no aplica.
            TeamTieGameLineupCompleteGuard::ensureCompleteForSet($game);

            // Regla 7 (TABLES-3): antes de cualquier escritura.
            GroupCheckInExceptionSetGuard::ensureCanRecordSet($game, $lockedGroup);

            $game->loadMissing('teamTieGame.teamTie');

            if ($this->belongsToGroupStage($game)) {
                $game->competition->refresh();
                CompetitionStructureGuard::ensureGroupCountAllowsKnockout(
                    $game->competition,
                    field: 'game',
                    onlyIfStructureStillOpen: true,
                );
            }

            $oldSetsWon = $game->setsWonCount($game->sets);
            $oldStatus = $game->status;

            $competition = $game->competition;
            // Fallback legacy: partidos sin snapshot (pre-PR3 o migración incompleta).
            $setsToWin = (int) ($game->sets_to_win ?? $competition->sets_to_win);
            $setNumber = (int) $payload['set_number'];

            if ($game->best_of !== null && $setNumber > $game->best_of) {
                throw ValidationException::withMessages([
                    'set_number' => [
                        sprintf('El partido es a mejor de %d y no admite más sets.', $game->best_of),
                    ],
                ]);
            }

            $setsWon = $game->setsWonCount($game->sets);

            if ($setsWon['player1'] >= $setsToWin
                || $setsWon['player2'] >= $setsToWin) {
                throw ValidationException::withMessages([
                    'game' => ['El partido ya tiene un ganador definido.'],
                ]);
            }

            $player1Score = (int) $payload['player1_score'];
            $player2Score = (int) $payload['player2_score'];

            $this->scoreValidator->validate(
                player1Score: $player1Score,
                player2Score: $player2Score,
                pointsPerSet: (int) $competition->points_per_set,
            );

            try {
                $game->sets()->create([
                    'set_number' => $setNumber,
                    'player1_score' => $player1Score,
                    'player2_score' => $player2Score,
                ]);
            } catch (QueryException $exception) {
                if ((string) $exception->getCode() === '23000') {
                    throw ValidationException::withMessages([
                        'set_number' => ['Ya existe un set con ese número en el partido.'],
                    ]);
                }

                throw $exception;
            }

            $game->load('sets');
            $setsWon = $game->setsWonCount($game->sets);

            if ($setsWon['player1'] >= $setsToWin) {
                GameEntryInvariantGuard::assertWinnerIsSideOfGame($game, (int) $game->entry1_id);
                $game->winner_entry_id = $game->entry1_id;
                $game->status = GameStatus::Finished;
                $game->finished_at = now();
            } elseif ($setsWon['player2'] >= $setsToWin) {
                GameEntryInvariantGuard::assertWinnerIsSideOfGame($game, (int) $game->entry2_id);
                $game->winner_entry_id = $game->entry2_id;
                $game->status = GameStatus::Finished;
                $game->finished_at = now();
            } else {
                $game->winner_entry_id = null;
                $game->status = GameStatus::InProgress;
                $game->finished_at = null;
            }

            $game->save();

            $newSetsWon = $game->setsWonCount($game->sets);
            $matchFinished = $game->status === GameStatus::Finished;

            $game->load(Game::DISPLAY_RELATIONS);

            $this->auditLogger->log(new AuditEntry(
                action: AuditAction::GAME_SET_RECORDED,
                logName: 'games',
                subject: $game,
                context: AuditContextBuilder::fromGame($game),
                old: [
                    'player1_sets_won' => $oldSetsWon['player1'],
                    'player2_sets_won' => $oldSetsWon['player2'],
                    'status' => $oldStatus->value,
                ],
                new: [
                    'player1_sets_won' => $newSetsWon['player1'],
                    'player2_sets_won' => $newSetsWon['player2'],
                    'status' => $game->status->value,
                ],
                summary: array_merge([
                    'set_number' => $setNumber,
                    'player1_score' => $player1Score,
                    'player2_score' => $player2Score,
                    'match_finished' => $matchFinished,
                    'winner_entry_id' => $game->winner_entry_id,
                    'winner_display_name' => $game->winnerEntry !== null
                        ? CompetitionEntryDisplayName::for($game->winnerEntry)
                        : null,
                ], $this->legacyWinnerAuditFields($game)),
            ));

            if ($game->teamTieGame !== null) {
                ($this->recalculateTeamTieOutcome)((int) $game->teamTieGame->team_tie_id);
            } elseif ($matchFinished) {
                $this->consolidateOutcome->persistIfCompleted($game->competition);
            }

            if ($matchFinished && $game->group_id !== null && $game->teamTieGame === null) {
                TableAllocationScheduler::afterCommit((int) $game->competition->tournament_id);
            }

            return $game->fresh(Game::DISPLAY_RELATIONS);
        }, 3);
    }

    private function belongsToGroupStage(Game $game): bool
    {
        if ($game->group_id !== null) {
            return true;
        }

        $teamTie = $game->teamTieGame?->teamTie;

        return $teamTie !== null && $teamTie->group_id !== null;
    }

    /**
     * @return array<string, mixed>
     */
    private function legacyWinnerAuditFields(Game $game): array
    {
        $game->loadMissing('competition');

        $type = $game->competition?->type;

        if (! ($type instanceof CompetitionType ? $type === CompetitionType::Singles : (string) $type === CompetitionType::Singles->value)) {
            return [];
        }

        return [
            'winner_id' => $game->singlesWinnerId(),
        ];
    }
}
