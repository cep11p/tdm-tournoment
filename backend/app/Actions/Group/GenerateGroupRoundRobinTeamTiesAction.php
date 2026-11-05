<?php

namespace App\Actions\Group;

use App\Data\Audit\AuditEntry;
use App\Enums\AuditAction;
use App\Enums\CompetitionType;
use App\Models\Group;
use App\Models\TeamTie;
use App\Support\Audit\AuditContextBuilder;
use App\Support\Audit\AuditLogger;
use App\Support\Competition\CompetitionFormatGuard;
use App\Support\Competition\LateGroupMutationGuard;
use App\Support\Competition\TeamCompetitionSchedulingGuard;
use App\Support\Group\GroupActiveEntries;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class GenerateGroupRoundRobinTeamTiesAction
{
    public function __construct(
        private readonly BuildGroupRoundRobinTeamTiesAction $buildRoundRobin,
        private readonly AuditLogger $auditLogger,
    ) {}

    /**
     * Genera el round-robin del grupo o, si ya tiene enfrentamientos,
     * completa solo los faltantes.
     *
     * @return Collection<int, TeamTie>
     */
    public function __invoke(Group $group): Collection
    {
        $group->loadMissing('competition.tournament');
        TournamentLifecycleGuard::ensureMutableForGroup($group);
        CompetitionFormatGuard::ensureGroupStage($group->competition);
        TeamCompetitionSchedulingGuard::ensureFormatConfigured($group->competition);

        $type = $group->competition->type instanceof CompetitionType
            ? $group->competition->type
            : CompetitionType::from((string) $group->competition->type);

        if ($type !== CompetitionType::Team) {
            throw ValidationException::withMessages([
                'group' => ['La generación de enfrentamientos por equipos solo aplica a competencias por equipos.'],
            ]);
        }

        return DB::transaction(fn (): Collection => $this->syncLocked($group));
    }

    /**
     * Completa el round-robin por equipos del grupo. Debe invocarse dentro de
     * una transacción ya abierta. Toma locks en orden: Group → GroupEntries → TeamTies.
     * Completar un fixture existente exige que la competencia admita cambios
     * tardíos (sin llave y sin partidos iniciados o finalizados).
     *
     * @return Collection<int, TeamTie>
     */
    public function syncLocked(Group $group): Collection
    {
        $lockedGroup = Group::query()
            ->whereKey($group->id)
            ->lockForUpdate()
            ->firstOrFail();

        if ($group->relationLoaded('competition')) {
            $lockedGroup->setRelation('competition', $group->competition);
        } else {
            $lockedGroup->loadMissing('competition');
        }

        $lockedGroup->groupEntries()->lockForUpdate()->get();
        $existingBefore = $lockedGroup->teamTies()->lockForUpdate()->count();
        $entryCount = $lockedGroup->groupEntries()->count();

        if ($existingBefore > 0) {
            LateGroupMutationGuard::ensureAllowed($lockedGroup->competition);
        }

        if (! GroupActiveEntries::requiresSchedule($lockedGroup)) {
            throw ValidationException::withMessages([
                'group' => ['El grupo necesita al menos 2 equipos activos.'],
            ]);
        }

        $created = ($this->buildRoundRobin)($lockedGroup);
        $teamTiesCreated = $created->count();

        if ($teamTiesCreated === 0) {
            return $created;
        }

        $this->auditLogger->log(new AuditEntry(
            action: AuditAction::GROUPS_ROUND_ROBIN_GENERATED,
            logName: 'groups',
            subject: $lockedGroup,
            context: AuditContextBuilder::fromGroup($lockedGroup),
            new: [
                'team_ties_count' => $teamTiesCreated,
                'team_ties_total_after' => $existingBefore + $teamTiesCreated,
            ],
            summary: [
                'schedule_type' => 'team_tie',
                'teams_assigned' => $entryCount,
                'team_ties_created' => $teamTiesCreated,
                'existing_team_ties_before' => $existingBefore,
                'team_ties_total_after' => $existingBefore + $teamTiesCreated,
            ],
        ));

        return $created;
    }
}
