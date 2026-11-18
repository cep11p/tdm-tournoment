<?php

namespace Tests\Unit\PlayingTable;

use App\Enums\AuditAction;
use PHPUnit\Framework\TestCase;

/**
 * Códigos de auditoría de la asignación de mesas (TABLES-3).
 */
class TableAllocationAuditActionTest extends TestCase
{
    public function test_table_allocation_codes_have_spanish_labels_and_categories(): void
    {
        $expected = [
            'group.playing_table_assigned' => ['Asignación de mesa a grupo', 'Grupos'],
            'group.playing_table_released' => ['Liberación de mesa de grupo', 'Grupos'],
            'group.playing_table_moved' => ['Traslado de grupo de mesa', 'Grupos'],
            'group.check_in_exception_granted' => ['Habilitación excepcional de grupo', 'Grupos'],
            'group.check_in_exception_revoked' => ['Revocación de habilitación excepcional', 'Grupos'],
            'tournament.playing_table_failure_reported' => ['Falla de mesa', 'Torneos'],
            'tournament.table_allocation_paused' => ['Pausa de asignación de mesas', 'Torneos'],
            'tournament.table_allocation_resumed' => ['Reanudación de asignación de mesas', 'Torneos'],
        ];

        foreach ($expected as $code => [$label, $category]) {
            $action = AuditAction::from($code);
            $this->assertSame($label, $action->label(), $code);
            $this->assertSame($category, $action->categoryLabel(), $code);
        }
    }

    public function test_manual_reservation_and_call_codes_no_longer_exist(): void
    {
        foreach (['group.playing_table_reserved', 'game.called', 'game.call_cancelled'] as $code) {
            $this->assertNull(AuditAction::tryFrom($code), $code);
        }
    }
}
