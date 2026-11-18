<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * TABLES-3: asignación automática de mesas por grupo con cola FIFO por torneo.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('groups', function (Blueprint $table): void {
            // Mesa asignada mientras el grupo juega: una mesa por grupo y un grupo por mesa.
            $table->foreignId('playing_table_id')
                ->nullable()
                ->after('name')
                ->unique()
                ->constrained('playing_tables')
                ->restrictOnDelete();
            // Prioridad FIFO; se conserva mientras el grupo juega.
            $table->timestamp('table_queued_at')->nullable()->after('playing_table_id');
            $table->timestamp('table_assigned_at')->nullable()->after('table_queued_at');
            // Habilitación excepcional con participantes sin acreditar.
            $table->timestamp('check_in_exception_at')->nullable()->after('table_assigned_at');
            $table->foreignId('check_in_exception_by')
                ->nullable()
                ->after('check_in_exception_at')
                ->constrained('users')
                ->nullOnDelete();
        });

        Schema::table('tournaments', function (Blueprint $table): void {
            $table->timestamp('table_assignment_paused_at')->nullable();
        });

        // La mesa se asigna al grupo, no al partido (reemplaza la ocupación de TABLES-2).
        Schema::table('games', function (Blueprint $table): void {
            $table->dropForeign(['playing_table_id']);
            $table->dropUnique(['playing_table_id']);
            $table->dropColumn('playing_table_id');
        });
    }

    public function down(): void
    {
        Schema::table('games', function (Blueprint $table): void {
            $table->foreignId('playing_table_id')
                ->nullable()
                ->after('table_number')
                ->unique()
                ->constrained('playing_tables')
                ->nullOnDelete();
        });

        Schema::table('tournaments', function (Blueprint $table): void {
            $table->dropColumn('table_assignment_paused_at');
        });

        Schema::table('groups', function (Blueprint $table): void {
            $table->dropConstrainedForeignId('check_in_exception_by');
            $table->dropColumn(['check_in_exception_at', 'table_assigned_at', 'table_queued_at']);
            $table->dropConstrainedForeignId('playing_table_id');
        });
    }
};
