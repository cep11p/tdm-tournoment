<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Posición de la llave sin ningún participante por cupos vacantes. No es un
 * partido ni un enfrentamiento: no tiene participantes, ganador ni sets.
 */
class BracketEmptyMatch extends Model
{
    protected $guarded = [];

    protected function casts(): array
    {
        return [
            'bracket_id' => 'integer',
            'bracket_round' => 'integer',
            'bracket_match' => 'integer',
        ];
    }

    public function bracket(): BelongsTo
    {
        return $this->belongsTo(Bracket::class);
    }

    /**
     * @return array{bracket_round: int, bracket_match: int}
     */
    public function toStructurePayload(): array
    {
        return [
            'bracket_round' => (int) $this->bracket_round,
            'bracket_match' => (int) $this->bracket_match,
        ];
    }
}
