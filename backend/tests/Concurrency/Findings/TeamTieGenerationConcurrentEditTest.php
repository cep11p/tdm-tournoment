<?php

namespace Tests\Concurrency\Findings;

use App\Models\TeamTie;
use PHPUnit\Framework\Attributes\Group as TestGroup;
use PHPUnit\Framework\Attributes\Test;
use Tests\Concurrency\Scenarios\ScenarioTestCase;
use Tests\Concurrency\Support\BarrierHook;
use Tests\Concurrency\Support\Wait;

/**
 * HALLAZGO (sin corregir): GenerateGroupRoundRobinTeamTiesAction falla con
 * 1020 si una edición de la competencia, aunque sea solo el nombre, confirma
 * mientras la generación está en curso.
 *
 * La generación abre su vista antes de insertar. La inserción del primer
 * enfrentamiento comprueba la FK team_ties.competition_id con un lock
 * compartido de la competencia y espera el lock exclusivo de la edición. Al
 * confirmarse la edición, la fila de la competencia cambió después de la
 * vista y MariaDB responde 1020. La Action no reintenta: en la API es un 500.
 * Un reintento simple no alcanza, porque la competencia (y su formato) se
 * leen antes de la transacción.
 *
 * Esta prueba afirma que la generación termina bien y FALLA mientras el
 * hallazgo exista. Grupo `finding`, excluido de la corrida por defecto.
 */
#[TestGroup('finding')]
final class TeamTieGenerationConcurrentEditTest extends ScenarioTestCase
{
    #[Test]
    public function team_tie_generation_survives_a_concurrent_rename(): void
    {
        $team = $this->fixtures()->unscheduledTeamGroup($this->fixtures()->tournament());

        $barrier = $this->concurrency()->barrier('committing', on: BarrierHook::ON_COMMITTING);
        $this->concurrency()->actor('update', 'update-competition', [
            'competition_id' => (int) $team['competition']->id,
            'payload' => ['name' => 'Equipos renombrada'],
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $generation = $this->concurrency()->actor('generation', 'generate-schedule', [
            'group_id' => (int) $team['group']->id,
        ]);
        $connectionId = $this->concurrency()->actorConnectionId($generation);
        $diagnostics = $this->concurrency()->diagnostics();
        Wait::until(
            static fn (): ?bool => str_starts_with((string) ($diagnostics->process($connectionId)['Info'] ?? ''), 'insert into `team_ties`') ? true : null,
            10.0,
            'generación detenida en la inserción del enfrentamiento',
        );

        $barrier->release();
        $results = $this->concurrency()->waitAll();

        $this->assertTrue($results['update']->ok(), $results['update']->describe());
        $this->assertTrue($results['generation']->ok(), $results['generation']->describe());
        $this->assertTrue(TeamTie::query()->where('group_id', $team['group']->id)->exists());
    }
}
