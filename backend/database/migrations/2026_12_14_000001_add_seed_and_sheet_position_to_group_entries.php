<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Agrega is_seeded y sheet_position a group_entries.
     *
     * Las filas existentes reciben sheet_position según el criterio de
     * numeración vigente al momento de migrar (competition_entry_id ASC
     * dentro del grupo), para no alterar en silencio los fixtures ya
     * generados. is_seeded queda en false: la siembra histórica no se
     * reconstruye. No hay fallback de lectura por competition_entry_id.
     */
    public function up(): void
    {
        Schema::table('group_entries', function (Blueprint $table): void {
            $table->boolean('is_seeded')->default(false);
            $table->unsignedSmallInteger('sheet_position')->nullable();
        });

        $groupIds = DB::table('group_entries')
            ->distinct()
            ->orderBy('group_id')
            ->pluck('group_id');

        foreach ($groupIds as $groupId) {
            $rows = DB::table('group_entries')
                ->where('group_id', $groupId)
                ->orderBy('competition_entry_id')
                ->orderBy('id')
                ->get(['id']);

            $position = 1;

            foreach ($rows as $row) {
                DB::table('group_entries')
                    ->where('id', $row->id)
                    ->update(['sheet_position' => $position]);
                $position++;
            }
        }

        Schema::table('group_entries', function (Blueprint $table): void {
            $table->unsignedSmallInteger('sheet_position')->nullable(false)->change();
            $table->unique(['group_id', 'sheet_position'], 'ge_group_sheet_position_unique');
        });

        $this->addSheetPositionCheck();
    }

    public function down(): void
    {
        $this->dropSheetPositionCheck();

        Schema::table('group_entries', function (Blueprint $table): void {
            $table->dropUnique('ge_group_sheet_position_unique');
            $table->dropColumn(['is_seeded', 'sheet_position']);
        });
    }

    private function addSheetPositionCheck(): void
    {
        if (Schema::getConnection()->getDriverName() === 'sqlite') {
            return;
        }

        DB::statement('ALTER TABLE group_entries ADD CONSTRAINT ge_sheet_position_positive_check CHECK (sheet_position >= 1)');
    }

    private function dropSheetPositionCheck(): void
    {
        if (Schema::getConnection()->getDriverName() === 'sqlite') {
            return;
        }

        DB::statement('ALTER TABLE group_entries DROP CONSTRAINT ge_sheet_position_positive_check');
    }
};
