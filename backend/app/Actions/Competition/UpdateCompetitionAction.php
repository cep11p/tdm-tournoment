<?php

namespace App\Actions\Competition;

use App\Data\Audit\AuditEntry;
use App\Enums\AuditAction;
use App\Models\Competition;
use App\Models\Game;
use App\Support\Audit\AuditChangeResolver;
use App\Support\Audit\AuditCompetitionAttributes;
use App\Support\Audit\AuditContextBuilder;
use App\Support\Audit\AuditLogger;
use App\Support\Competition\CompetitionCategorySync;
use App\Support\Competition\CompetitionStructureGuard;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

final class UpdateCompetitionAction
{
    public function __construct(
        private readonly AuditLogger $auditLogger,
    ) {}

    public function __invoke(Competition $competition, array $payload): Competition
    {
        unset($payload['sets_to_win']);

        $payload = CompetitionCategorySync::apply($payload, $competition);

        // Reintenta 1020 y la víctima de un deadlock: ver lockGames().
        return DB::transaction(function () use ($competition, $payload): Competition {
            $changedFields = CompetitionStructureGuard::changedFields(
                Competition::query()->findOrFail($competition->id),
                $payload,
            );
            $lockedGames = $changedFields === [] ? null : $this->lockGames($competition);

            $competition = Competition::query()->lockForUpdate()->findOrFail($competition->id);
            TournamentLifecycleGuard::ensureMutableForCompetition($competition);

            if ($lockedGames !== null) {
                CompetitionStructureGuard::ensureChangesAllowed($competition, $changedFields, $lockedGames);
            }

            $competition->fill($payload);

            $changes = AuditChangeResolver::resolve(
                $competition,
                AuditCompetitionAttributes::auditableFields(),
            );

            if ($changes === null) {
                return $competition;
            }

            $changes = AuditCompetitionAttributes::enrichCategoryNames($changes);

            $competition->save();
            $competition->loadMissing(['tournament', 'categoryModel:id,name']);

            $this->auditLogger->log(new AuditEntry(
                action: AuditAction::COMPETITION_UPDATED,
                logName: 'competitions',
                subject: $competition,
                context: AuditContextBuilder::fromCompetition($competition),
                old: $changes['old'],
                new: $changes['new'],
                summary: [
                    'competition_id' => $competition->id,
                    'competition_name' => $competition->name,
                    'changed_fields' => array_keys($changes['new']),
                ],
            ));

            return $competition->refresh();
        }, 3);
    }

    /**
     * Locks: Games de la competencia → Competition, el orden de la carga de
     * sets y del W.O. (el cambio de estado de un partido toma un lock
     * compartido de la competencia por la FK games.competition_id). El rango
     * por competition_id también bloquea la inserción de partidos.
     *
     * Los campos a validar salen de la lectura consistente previa: si otra
     * sesión confirma cambios en esos partidos o en la competencia antes de
     * estos locks, MariaDB (innodb_snapshot_isolation) responde 1020 y la
     * transacción se reintenta con una vista nueva.
     *
     * @return Collection<int, Game>
     */
    private function lockGames(Competition $competition): Collection
    {
        return Game::query()
            ->where('competition_id', $competition->id)
            ->orderBy('id')
            ->lockForUpdate()
            ->get(['id', 'status', 'is_bye']);
    }
}
