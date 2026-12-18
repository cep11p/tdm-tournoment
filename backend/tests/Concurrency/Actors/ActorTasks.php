<?php

namespace Tests\Concurrency\Actors;

use Tests\Concurrency\Support\Exceptions\HarnessException;

/**
 * Registro de tareas disponibles para los actores. Los escenarios
 * funcionales agregan aquí las tareas que invocan Actions reales.
 */
final class ActorTasks
{
    /** @var array<string, class-string<ActorTask>> */
    private const TASKS = [
        'sql' => SqlScriptTask::class,
        'reconcile' => ReconcileTournamentTask::class,
        'recalculate' => RecalculateAllocationTask::class,
        'check-in' => CheckInMemberTask::class,
        'record-set' => RecordGameSetTask::class,
        'regenerate-groups' => RegenerateRandomGroupsTask::class,
        'start-team-tie' => StartTeamTieTask::class,
        'set-lineup' => SetTeamTieLineupTask::class,
        'pause' => PauseAllocationTask::class,
        'resume' => ResumeAllocationTask::class,
        'publish-tournament' => PublishTournamentTask::class,
        'unpublish-tournament' => UnpublishTournamentTask::class,
        'rename-tournament' => RenameTournamentTask::class,
        'close-tournament' => CloseTournamentTask::class,
        'update-tournament' => UpdateTournamentTask::class,
        'update-competition' => UpdateCompetitionTask::class,
        'withdraw-entry' => WithdrawGroupEntryTask::class,
        'generate-schedule' => GenerateGroupScheduleTask::class,
    ];

    public static function resolve(string $name): ActorTask
    {
        $class = self::TASKS[$name] ?? throw new HarnessException("Tarea de actor desconocida: {$name}.");

        return new $class;
    }
}
