<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Una inscripción con clasificación final persistida no puede
     * eliminarse: la fila oficial ya no se borra en cascada.
     */
    public function up(): void
    {
        $this->replaceEntryForeignKey(restrict: true);
    }

    public function down(): void
    {
        $this->replaceEntryForeignKey(restrict: false);
    }

    private function replaceEntryForeignKey(bool $restrict): void
    {
        // SQLite solo identifica la FK por sus columnas; los demás motores, por nombre.
        $foreignKey = Schema::getConnection()->getDriverName() === 'sqlite'
            ? ['competition_entry_id', 'competition_id']
            : 'cfs_entry_competition_fk';

        Schema::table('competition_final_standings', function (Blueprint $table) use ($foreignKey): void {
            $table->dropForeign($foreignKey);
        });

        Schema::table('competition_final_standings', function (Blueprint $table) use ($restrict): void {
            $foreign = $table->foreign(['competition_entry_id', 'competition_id'], 'cfs_entry_competition_fk')
                ->references(['id', 'competition_id'])
                ->on('competition_entries');

            $restrict ? $foreign->restrictOnDelete() : $foreign->cascadeOnDelete();
        });
    }
};
