<?php

namespace App\Actions\Tournament;

use App\Data\Audit\AuditEntry;
use App\Enums\AuditAction;
use App\Models\Tournament;
use App\Support\Audit\AuditContextBuilder;
use App\Support\Audit\AuditLogger;
use Illuminate\Support\Facades\DB;

final class UnpublishTournamentAction
{
    public function __construct(
        private readonly AuditLogger $auditLogger,
    ) {}

    public function __invoke(Tournament $tournament): Tournament
    {
        return DB::transaction(function () use ($tournament): Tournament {
            $tournament = Tournament::query()->lockForUpdate()->findOrFail($tournament->id);

            if (! $tournament->isPublished()) {
                return $tournament;
            }

            $previous = $tournament->published_at?->toIso8601String();
            $tournament->published_at = null;
            $tournament->save();
            $tournament->refresh();

            $this->auditLogger->log(new AuditEntry(
                action: AuditAction::TOURNAMENT_UNPUBLISHED,
                logName: 'tournaments',
                subject: $tournament,
                context: AuditContextBuilder::fromTournament($tournament),
                old: ['published_at' => $previous],
                new: ['published_at' => null],
                summary: [
                    'tournament_id' => $tournament->id,
                    'tournament_name' => $tournament->name,
                    'public_id' => $tournament->public_id,
                ],
            ));

            return $tournament;
        });
    }
}
