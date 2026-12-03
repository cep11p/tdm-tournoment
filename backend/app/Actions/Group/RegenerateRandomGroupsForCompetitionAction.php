<?php

namespace App\Actions\Group;

use App\Actions\TeamTie\DeleteTeamTieWithRubbersAction;
use App\Data\Audit\AuditEntry;
use App\Enums\AuditAction;
use App\Enums\CompetitionEntryStatus;
use App\Enums\CompetitionType;
use App\Enums\GameStatus;
use App\Enums\GroupTableReleaseReason;
use App\Enums\TableAllocationTrigger;
use App\Enums\TeamTieStatus;
use App\Models\Bracket;
use App\Models\Competition;
use App\Models\Game;
use App\Models\GameSet;
use App\Models\Group;
use App\Models\PlayingTable;
use App\Models\TeamTie;
use App\Models\TeamTieGame;
use App\Models\TeamTieGameMember;
use App\Models\Tournament;
use App\Support\Audit\AuditContextBuilder;
use App\Support\Audit\AuditLogger;
use App\Support\Competition\CompetitionFormatGuard;
use App\Support\Competition\CompetitionParticipantLabel;
use App\Support\Competition\CompetitionStructureGuard;
use App\Support\Group\RandomGroupDistributionGuard;
use App\Support\Group\SeededGroupEntriesGuard;
use App\Support\PlayingTable\TableAllocation;
use App\Support\PlayingTable\TableAllocationAuditor;
use App\Support\PlayingTable\TableAllocationScheduler;
use App\Support\TeamTie\TeamTieRubberLifecycleGuard;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class RegenerateRandomGroupsForCompetitionAction
{
    public const STARTED_TEAM_TIES_MESSAGE = 'No se pueden regenerar los grupos porque ya hay enfrentamientos iniciados o finalizados.';

    public function __construct(
        private readonly BuildRandomGroupsForCompetitionAction $buildRandomGroups,
        private readonly DeleteTeamTieWithRubbersAction $deleteTeamTieWithRubbers,
        private readonly AuditLogger $auditLogger,
        private readonly TableAllocationAuditor $tableAllocationAuditor,
    ) {}

    /**
     * @param  list<int>  $seededEntryIds
     * @return array{
     *     groups_removed: int,
     *     games_removed: int,
     *     team_ties_removed: int,
     *     bracket_removed: bool,
     *     groups_created: int,
     *     players_assigned: int,
     *     games_created: int,
     *     team_ties_created: int,
     *     groups: Collection<int, Group>,
     * }
     */
    public function __invoke(Competition $competition, int $groupsCount, array $seededEntryIds = []): array
    {
        $competition->loadMissing('tournament');
        TournamentLifecycleGuard::ensureMutableForCompetition($competition);
        CompetitionFormatGuard::ensureGroupStage($competition);
        CompetitionStructureGuard::ensureEditable($competition);

        if (! $competition->groups()->exists()) {
            throw ValidationException::withMessages([
                'competition' => ['La competencia no tiene grupos para regenerar.'],
            ]);
        }

        $this->ensureNoNonPendingTeamTies($competition);
        TeamTieRubberLifecycleGuard::ensureRegenerationAllowed($competition);

        $eligibleEntryIds = $competition->entries()
            ->where('status', CompetitionEntryStatus::Active)
            ->orderBy('id')
            ->pluck('id')
            ->map(static fn (mixed $id): int => (int) $id)
            ->all();

        $playerCount = count($eligibleEntryIds);

        if ($playerCount < 2) {
            throw ValidationException::withMessages([
                'competition' => [CompetitionParticipantLabel::minimumForGroups($competition)],
            ]);
        }

        RandomGroupDistributionGuard::ensureValid($playerCount, $groupsCount);
        SeededGroupEntriesGuard::ensureValid($eligibleEntryIds, $seededEntryIds, $groupsCount);

        return DB::transaction(function () use ($competition, $groupsCount, $seededEntryIds): array {
            $this->releasePlayingTables($competition);
            $this->ensureRegenerationStillAllowed($competition);

            $oldGroupsCount = $competition->groups()->count();
            $oldGamesCount = Game::query()
                ->where('competition_id', $competition->id)
                ->count();
            $oldTeamTiesCount = TeamTie::query()
                ->where('competition_id', $competition->id)
                ->count();
            $bracketExists = $competition->brackets()->exists();

            $groupsRemoved = $oldGroupsCount;
            $gamesRemoved = 0;
            $teamTiesRemoved = 0;
            $bracketRemoved = false;

            $bracket = $competition->brackets()->first();

            if ($bracket instanceof Bracket) {
                $gamesRemoved += $this->deleteBracketGames($bracket);
                $bracket->delete();
                $bracketRemoved = true;
            }

            $gamesRemoved += Game::query()
                ->where('competition_id', $competition->id)
                ->whereNotNull('group_id')
                ->where('status', GameStatus::Pending)
                ->delete();

            $pendingTeamTies = TeamTie::query()
                ->where('competition_id', $competition->id)
                ->where('status', TeamTieStatus::Pending)
                ->get();

            foreach ($pendingTeamTies as $teamTie) {
                ($this->deleteTeamTieWithRubbers)($teamTie);
                $teamTiesRemoved++;
            }

            $competition->groups()->delete();

            $buildResult = ($this->buildRandomGroups)($competition, $groupsCount, $seededEntryIds);

            $result = [
                'groups_removed' => $groupsRemoved,
                'games_removed' => $gamesRemoved,
                'team_ties_removed' => $teamTiesRemoved,
                'bracket_removed' => $bracketRemoved,
                ...$buildResult,
            ];

            $this->auditLogger->log(new AuditEntry(
                action: AuditAction::GROUPS_REGENERATED,
                logName: 'groups',
                subject: $competition,
                context: AuditContextBuilder::fromCompetition($competition),
                old: [
                    'groups_count' => $oldGroupsCount,
                    'games_count' => $oldGamesCount,
                    'team_ties_count' => $oldTeamTiesCount,
                    'bracket_exists' => $bracketExists,
                ],
                new: [
                    'groups_count' => $buildResult['groups_created'],
                    'games_count' => $buildResult['games_created'],
                    'team_ties_count' => $buildResult['team_ties_created'],
                ],
                summary: [
                    'groups_removed' => $groupsRemoved,
                    'games_removed' => $gamesRemoved,
                    'team_ties_removed' => $teamTiesRemoved,
                    'bracket_removed' => $bracketRemoved,
                    'groups_created' => $buildResult['groups_created'],
                    'players_assigned' => $buildResult['players_assigned'],
                    'games_created' => $buildResult['games_created'],
                    'team_ties_created' => $buildResult['team_ties_created'],
                    'seeded_entry_ids' => $seededEntryIds,
                ],
            ));

            TableAllocationScheduler::afterCommit(
                (int) $competition->tournament_id,
                TableAllocationTrigger::Regeneration,
            );

            return $result;
        });
    }

    /**
     * Libera las mesas de los grupos de esta competencia sin afectar a otras.
     * Locks: Tournament → Groups de la competencia (id ascendente) → PlayingTables.
     */
    private function releasePlayingTables(Competition $competition): void
    {
        Tournament::query()->whereKey($competition->tournament_id)->lockForUpdate()->firstOrFail();

        // Lock por clave primaria, en id ascendente (ver ReconcileTournamentTableAllocationAction).
        $groups = Group::query()
            ->whereKey($competition->groups()->pluck('id')->all())
            ->orderBy('id')
            ->lockForUpdate()
            ->get();

        $tables = PlayingTable::query()
            ->whereIn('id', $groups->pluck('playing_table_id')->filter()->all())
            ->orderBy('id')
            ->lockForUpdate()
            ->get()
            ->keyBy('id');

        // Los locks de arriba se toman igual con el módulo apagado.
        // Acá solo se omiten la liberación y la auditoría de mesas.
        if (! TableAllocation::enabled()) {
            return;
        }

        foreach ($groups as $group) {
            $table = $group->playing_table_id !== null ? $tables->get((int) $group->playing_table_id) : null;

            if ($table === null) {
                continue;
            }

            $assignedAt = $group->table_assigned_at?->toISOString();
            $group->playing_table_id = null;
            $group->table_assigned_at = null;
            $group->save();
            $group->setRelation('competition', $competition);

            $this->tableAllocationAuditor->released(
                $group,
                $table,
                $assignedAt,
                GroupTableReleaseReason::Regenerated,
                TableAllocationTrigger::Regeneration,
            );
        }
    }

    private function ensureNoNonPendingTeamTies(Competition $competition): void
    {
        if (! $this->isTeamCompetition($competition)) {
            return;
        }

        $hasNonPendingTeamTies = TeamTie::query()
            ->where('competition_id', $competition->id)
            ->where('status', '!=', TeamTieStatus::Pending)
            ->exists();

        if ($hasNonPendingTeamTies) {
            throw ValidationException::withMessages([
                'competition' => [self::STARTED_TEAM_TIES_MESSAGE],
            ]);
        }
    }

    /**
     * Relectura actual, después de Torneo → Grupos → Mesas.
     * Sigue con Partidos → sets de esos partidos → Enfrentamientos →
     * partidos internos → lineups. Un exists previo no ve un commit
     * posterior en REPEATABLE READ; estas filas sí.
     * Cualquier rechazo revierte la transacción completa.
     */
    private function ensureRegenerationStillAllowed(Competition $competition): void
    {
        $games = Game::query()
            ->where('competition_id', $competition->id)
            ->orderBy('id')
            ->lockForUpdate()
            ->get();

        if ($this->hasRealStartedGames($games)) {
            $this->rejectRegeneration(CompetitionStructureGuard::LOCK_MESSAGE);
        }

        if (! $this->isTeamCompetition($competition)) {
            return;
        }

        $pendingGameIds = $games
            ->filter(static fn (Game $game): bool => $game->status === GameStatus::Pending)
            ->map(static fn (Game $game): int => (int) $game->id)
            ->all();
        $pendingGamesWithSets = $this->lockPendingGameSets($pendingGameIds);

        $teamTies = TeamTie::query()
            ->where('competition_id', $competition->id)
            ->orderBy('id')
            ->lockForUpdate()
            ->get();

        if ($teamTies->contains(static fn (TeamTie $teamTie): bool => $teamTie->status !== TeamTieStatus::Pending)) {
            $this->rejectRegeneration(self::STARTED_TEAM_TIES_MESSAGE);
        }

        if ($this->lockLineups($teamTies)) {
            $this->rejectRegeneration(TeamTieRubberLifecycleGuard::LINEUPS_MESSAGE);
        }

        if ($pendingGamesWithSets) {
            $this->rejectRegeneration(TeamTieRubberLifecycleGuard::STARTED_RUBBERS_MESSAGE);
        }
    }

    /**
     * @param  Collection<int, Game>  $games
     */
    private function hasRealStartedGames(Collection $games): bool
    {
        return $games->contains(static function (Game $game): bool {
            if ($game->is_bye) {
                return false;
            }

            return in_array($game->status, [GameStatus::InProgress, GameStatus::Finished], true);
        });
    }

    /**
     * @param  list<int>  $gameIds
     */
    private function lockPendingGameSets(array $gameIds): bool
    {
        if ($gameIds === []) {
            return false;
        }

        sort($gameIds);

        return GameSet::query()
            ->whereIn('game_id', $gameIds)
            ->orderBy('game_id')
            ->orderBy('set_number')
            ->lockForUpdate()
            ->get(['id'])
            ->isNotEmpty();
    }

    /**
     * @param  Collection<int, TeamTie>  $teamTies
     */
    private function lockLineups(Collection $teamTies): bool
    {
        if ($teamTies->isEmpty()) {
            return false;
        }

        $teamTieIds = $teamTies->modelKeys();
        sort($teamTieIds);

        $teamTieGameIds = TeamTieGame::query()
            ->whereIn('team_tie_id', $teamTieIds)
            ->orderBy('team_tie_id')
            ->orderBy('slot_order')
            ->lockForUpdate()
            ->pluck('id');

        if ($teamTieGameIds->isEmpty()) {
            return false;
        }

        return TeamTieGameMember::query()
            ->whereIn('team_tie_game_id', $teamTieGameIds->all())
            ->orderBy('team_tie_game_id')
            ->orderBy('id')
            ->lockForUpdate()
            ->get(['id'])
            ->isNotEmpty();
    }

    private function isTeamCompetition(Competition $competition): bool
    {
        $type = $competition->type instanceof CompetitionType
            ? $competition->type
            : CompetitionType::from((string) $competition->type);

        return $type === CompetitionType::Team;
    }

    private function rejectRegeneration(string $message): never
    {
        throw ValidationException::withMessages([
            'competition' => [$message],
        ]);
    }

    private function deleteBracketGames(Bracket $bracket): int
    {
        return Game::query()
            ->where('bracket_id', $bracket->id)
            ->where(function ($query): void {
                $query->where('status', GameStatus::Pending)
                    ->orWhere('is_bye', true);
            })
            ->delete();
    }
}
