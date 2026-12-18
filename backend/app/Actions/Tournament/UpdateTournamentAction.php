<?php

namespace App\Actions\Tournament;

use App\Data\Audit\AuditEntry;
use App\Enums\AuditAction;
use App\Enums\TournamentStatus;
use App\Models\Game;
use App\Models\Tournament;
use App\Support\Audit\AuditChangeResolver;
use App\Support\Audit\AuditContextBuilder;
use App\Support\Audit\AuditLogger;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class UpdateTournamentAction
{
    public const END_BEFORE_START_MESSAGE = 'La fecha de fin no puede ser anterior a la fecha de inicio.';

    /**
     * @var list<string>
     */
    private const AUDITABLE_FIELDS = [
        'name',
        'location',
        'start_date',
        'end_date',
        'status',
    ];

    /**
     * @var list<string>
     */
    private const DESCRIPTIVE_FIELDS = [
        'name',
        'location',
        'start_date',
        'end_date',
    ];

    public function __construct(
        private readonly AuditLogger $auditLogger,
    ) {}

    public function __invoke(Tournament $tournament, array $payload): Tournament
    {
        unset($payload['public_id'], $payload['published_at']);

        // Reintenta 1020: ver lockCompetitionGames().
        return DB::transaction(function () use ($tournament, $payload): Tournament {
            $tournament = Tournament::query()->lockForUpdate()->findOrFail($tournament->id);

            if ($tournament->status === TournamentStatus::Finished) {
                if (array_key_exists('status', $payload)) {
                    throw ValidationException::withMessages([
                        'status' => ['No se puede modificar el estado de un torneo finalizado.'],
                    ]);
                }

                $payload = array_intersect_key($payload, array_flip(self::DESCRIPTIVE_FIELDS));
            }

            if (isset($payload['status']) && $payload['status'] === TournamentStatus::Finished->value) {
                throw ValidationException::withMessages([
                    'status' => ['El torneo solo puede finalizarse mediante la operación de cierre.'],
                ]);
            }

            if ($this->startDateChanged($tournament, $payload)) {
                if ($tournament->status !== TournamentStatus::Finished) {
                    $this->lockCompetitionGames($tournament);
                }

                $reason = TournamentLifecycleGuard::startDateLockReason($tournament);

                if ($reason !== null) {
                    throw ValidationException::withMessages([
                        'start_date' => [$reason],
                    ]);
                }
            }

            $this->ensureEndDateNotBeforeStartDate($tournament, $payload);

            $tournament->fill($payload);

            $changes = AuditChangeResolver::resolve($tournament, self::AUDITABLE_FIELDS);

            if ($changes === null) {
                return $tournament;
            }

            $tournament->save();

            $this->auditLogger->log(new AuditEntry(
                action: AuditAction::TOURNAMENT_UPDATED,
                logName: 'tournaments',
                subject: $tournament->refresh(),
                context: AuditContextBuilder::fromTournament($tournament),
                old: $changes['old'],
                new: $changes['new'],
                summary: [
                    'tournament_id' => $tournament->id,
                    'tournament_name' => $tournament->name,
                    'changed_fields' => array_keys($changes['new']),
                ],
            ));

            return $tournament;
        }, 3);
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    private function startDateChanged(Tournament $tournament, array $payload): bool
    {
        if (! array_key_exists('start_date', $payload)) {
            return false;
        }

        return $this->dateString($payload['start_date']) !== $tournament->start_date?->toDateString();
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    private function ensureEndDateNotBeforeStartDate(Tournament $tournament, array $payload): void
    {
        $start = array_key_exists('start_date', $payload)
            ? $this->dateString($payload['start_date'])
            : $tournament->start_date?->toDateString();

        if (! array_key_exists('end_date', $payload) || $payload['end_date'] === null || $payload['end_date'] === '') {
            $end = array_key_exists('end_date', $payload)
                ? null
                : $tournament->end_date?->toDateString();
        } else {
            $end = $this->dateString($payload['end_date']);
        }

        if ($start !== null && $end !== null && $end < $start) {
            throw ValidationException::withMessages([
                'end_date' => [self::END_BEFORE_START_MESSAGE],
            ]);
        }
    }

    /**
     * El subquery de competencias es una lectura consistente que abre la
     * vista antes del lock: si otra sesión confirma cambios en un partido
     * mientras se espera su lock, MariaDB (innodb_snapshot_isolation)
     * responde 1020 y la transacción se reintenta con una vista nueva.
     */
    private function lockCompetitionGames(Tournament $tournament): void
    {
        Game::query()
            ->whereIn('competition_id', $tournament->competitions()->select('id'))
            ->orderBy('id')
            ->lockForUpdate()
            ->get(['id']);
    }

    private function dateString(mixed $value): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }

        return Carbon::parse((string) $value)->toDateString();
    }
}
