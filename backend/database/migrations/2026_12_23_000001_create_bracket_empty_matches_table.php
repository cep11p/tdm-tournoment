<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Cruces de la llave sin ningún participante (Etapa 2B.2b).
     *
     * Un registro marca una posición estructural (ronda y número de partido)
     * que quedó intencionalmente vacía por cupos vacantes. No es un partido:
     * no tiene participantes, ganador, sets, mesa ni árbitro. Cada posición de
     * una ronda generada tiene un partido/enfrentamiento o un cruce vacío,
     * nunca ambos (lo valida la aplicación). No hay backfill: ninguna llave
     * previa pudo tener cruces vacíos.
     */
    public function up(): void
    {
        Schema::create('bracket_empty_matches', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('bracket_id')
                ->constrained()
                ->cascadeOnDelete();
            $table->unsignedSmallInteger('bracket_round');
            $table->unsignedSmallInteger('bracket_match');
            $table->timestamps();

            $table->unique(
                ['bracket_id', 'bracket_round', 'bracket_match'],
                'bem_bracket_position_unique',
            );
        });

        $this->addPositiveChecks();
    }

    public function down(): void
    {
        Schema::dropIfExists('bracket_empty_matches');
    }

    private function addPositiveChecks(): void
    {
        if (Schema::getConnection()->getDriverName() === 'sqlite') {
            return;
        }

        DB::statement('ALTER TABLE bracket_empty_matches ADD CONSTRAINT bem_round_positive_check CHECK (bracket_round >= 1)');
        DB::statement('ALTER TABLE bracket_empty_matches ADD CONSTRAINT bem_match_positive_check CHECK (bracket_match >= 1)');
    }
};
