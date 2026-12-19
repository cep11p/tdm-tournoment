<?php

namespace App\Actions\Registration;

use App\Data\Audit\AuditEntry;
use App\Enums\AuditAction;
use App\Enums\CompetitionType;
use App\Models\Competition;
use App\Models\Game;
use App\Models\GroupManualTiebreakEntry;
use App\Support\Audit\AuditContextBuilder;
use App\Support\Audit\AuditLogger;
use App\Support\Competition\CompetitionEntryGuard;
use App\Support\Competition\CompetitionStructureGuard;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class DeleteRegistrationAction
{
    public function __construct(private readonly AuditLogger $auditLogger) {}

    public function __invoke(Competition $competition, int $entryId): void
    {
        DB::transaction(function () use ($competition, $entryId): void {
            $tournament = $competition->tournament()->lockForUpdate()->firstOrFail();
            // También se bloquean los pendientes para impedir que se inicien durante la baja.
            $games = $competition->games()->orderBy('id')->lockForUpdate()
                ->get(['id', 'status', 'is_bye', 'entry1_id', 'entry2_id', 'winner_entry_id']);
            $competition = $tournament->competitions()->lockForUpdate()->findOrFail($competition->id);
            $competition->setRelation('tournament', $tournament);
            $entry = $competition->entries()->lockForUpdate()->findOrFail($entryId);

            TournamentLifecycleGuard::ensureMutable($tournament);
            CompetitionEntryGuard::ensureEditable($competition);

            if ($entry->groupEntries()->lockForUpdate()->first()) {
                throw ValidationException::withMessages([
                    'entry' => 'Quitá la inscripción del grupo antes de eliminarla.',
                ]);
            }

            CompetitionStructureGuard::ensureChangesAllowed($competition, ['competition'], $games);

            if ($games->contains(fn (Game $game) => in_array($entryId, [(int) $game->entry1_id, (int) $game->entry2_id, (int) $game->winner_entry_id], true))
                || $competition->finalStandings()->where('competition_entry_id', $entryId)->exists()
                || GroupManualTiebreakEntry::where('competition_entry_id', $entryId)->exists()) {
                throw ValidationException::withMessages([
                    'entry' => 'La inscripción está vinculada a un partido, una clasificación final o un desempate.',
                ]);
            }

            $members = $entry->members()->orderBy('member_order')->lockForUpdate()->with('player')->get();
            $entry->setRelation('members', $members);
            $entry->setRelation('competition', $competition);
            $players = $members->pluck('player');
            $context = match ($competition->type) {
                CompetitionType::Singles => AuditContextBuilder::fromRegistrationContext($competition, $players->sole(), $entry),
                CompetitionType::Doubles => AuditContextBuilder::fromDoublesRegistrationContext($competition, $entry, $players),
                CompetitionType::Team => AuditContextBuilder::fromTeamRegistrationContext($competition, $entry, $players),
            };

            // La FK compuesta elimina en cascada únicamente los integrantes de esta inscripción.
            $entry->delete();

            $this->auditLogger->log(new AuditEntry(
                action: AuditAction::REGISTRATION_DELETED,
                logName: 'registrations',
                subject: $competition,
                context: $context,
                old: [
                    'competition_id' => $competition->id,
                    'competition_entry_id' => $entryId,
                    'status' => $entry->status->value,
                    'members' => $members->map->only(['id', 'player_id', 'member_order', 'checked_in_at'])->all(),
                ],
                summary: [
                    'registration_id' => $entryId,
                    'competition_entry_id' => $entryId,
                    'member_ids' => $players->pluck('id')->all(),
                ],
            ));
        }, 3);
    }
}
