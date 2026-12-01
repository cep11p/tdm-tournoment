<?php

namespace Tests\Concurrency\Findings;

use PHPUnit\Framework\Attributes\Group as TestGroup;
use PHPUnit\Framework\Attributes\Test;
use Tests\Concurrency\Scenarios\ScenarioTestCase;
use Tests\Concurrency\Support\Wait;

/**
 * HALLAZGO 8D-F1 (sin corregir): la prioridad de la cola es
 * (table_queued_at, id) y table_queued_at es TIMESTAMP sin fracciones de
 * segundo. Dos grupos que entran a la cola en reconciliaciones distintas
 * dentro del mismo segundo quedan empatados y gana el de id menor, aunque
 * haya entrado después.
 *
 * Esta prueba afirma el FIFO por orden real de entrada y FALLA mientras el
 * hallazgo exista. Grupo `finding`, excluido de la corrida por defecto.
 *
 * Reproducción: G0 juega en la única mesa. G2 se acredita y su
 * reconciliación lo encola; después G1 (id menor) se acredita y su
 * reconciliación lo encola, ambos dentro del mismo segundo de reloj (se
 * espera el comienzo de un segundo; si igual cruzan de segundo, la prueba
 * se omite). Al terminar G0, la mesa debería ir a G2.
 */
#[TestGroup('finding')]
final class QueueEntrySecondPrecisionTest extends ScenarioTestCase
{
    #[Test]
    public function group_that_entered_the_queue_first_gets_the_next_table(): void
    {
        $fixtures = $this->fixtures();
        $tournament = $fixtures->tournament();
        $competition = $fixtures->singlesCompetition($tournament);
        $players = $fixtures->players(9);

        $g0 = $fixtures->singlesGroup($competition, array_slice($players, 0, 3), 'Grupo 0');
        $g1 = $fixtures->singlesGroup($competition, array_slice($players, 3, 3), 'Grupo 1');
        $g2 = $fixtures->singlesGroup($competition, array_slice($players, 6, 3), 'Grupo 2');
        [$table] = $fixtures->tables($tournament, 1);
        $fixtures->checkInAllExcept($competition, [$players[3], $players[6]]);
        $this->assertSame((int) $table->id, $this->tableOf($g0), 'Estado inicial: G0 juega en la única mesa.');

        // Comienzo de un segundo de reloj, para que ambas entradas a la cola caigan en el mismo segundo.
        Wait::until(static fn (): bool => fmod(microtime(true), 1.0) < 0.05, 2.0, 'comienzo de un segundo de reloj');

        foreach (['c2' => $players[6], 'c1' => $players[3]] as $actor => $player) {
            $result = $this->concurrency()->actor($actor, 'check-in', [
                'competition_id' => (int) $competition->id,
                'member_id' => (int) $fixtures->member($competition, $player)->id,
            ])->wait();
            $this->assertTrue($result->ok(), $result->describe());
        }

        $g1Queued = $g1->fresh()->table_queued_at;
        $g2Queued = $g2->fresh()->table_queued_at;
        $this->assertNotNull($g1Queued);
        $this->assertNotNull($g2Queued);

        if (! $g1Queued->equalTo($g2Queued)) {
            $this->markTestSkipped('Las dos entradas a la cola cayeron en segundos distintos: no se reprodujo el empate.');
        }

        $mark = $this->auditMark();
        $fixtures->finishGroup($g0);

        $outcome = $this->captureOutcome('8D-F1 empate de table_queued_at', (int) $tournament->id, $mark, $this->concurrency()->waitAll());
        fwrite(STDERR, PHP_EOL.'Evidencia 8D-F1:'.PHP_EOL.sprintf(
            '  G2 (id %d) entró a la cola primero, G1 (id %d) después; ambos con table_queued_at = %s.',
            $g2->id,
            $g1->id,
            $g2Queued->toDateTimeString(),
        ).PHP_EOL.$outcome->audit->describe().PHP_EOL);

        $this->assertSame(
            (int) $table->id,
            $this->tableOf($g2),
            'HALLAZGO 8D-F1: la mesa liberada fue para G1, que entró a la cola después que G2 en el mismo segundo.',
        );
    }
}
