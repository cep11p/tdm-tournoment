<?php

namespace App\Actions\Tournament;

use App\Data\Audit\AuditEntry;
use App\Enums\AuditAction;
use App\Models\Tournament;
use App\Support\Audit\AuditContextBuilder;
use App\Support\Audit\AuditLogger;
use Illuminate\Support\Facades\DB;

final class PublishTournamentAction
{
    public function __construct(
        private readonly AuditLogger $auditLogger,
    ) {}

    public function __invoke(Tournament $tournament): Tournament
    {
        return DB::transaction(function () use ($tournament): Tournament {
            $tournament = Tournament::query()->lockForUpdate()->findOrFail($tournament->id);

            if ($tournament->isPublished()) {
                return $tournament;
            }

            $tournament->published_at = now();
            $tournament->save();
            $tournament->refresh();

            $this->auditLogger->log(new AuditEntry(
                action: AuditAction::TOURNAMENT_PUBLISHED,
                logName: 'tournaments',
                subject: $tournament,
                context: AuditContextBuilder::fromTournament($tournament),
                old: ['published_at' => null],
                new: ['published_at' => $tournament->published_at?->toIso8601String()],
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
