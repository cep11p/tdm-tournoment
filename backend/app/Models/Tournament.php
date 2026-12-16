<?php

namespace App\Models;

use App\Enums\TournamentStatus;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Str;

class Tournament extends Model
{
    use HasFactory;

    protected $guarded = [];

    protected static function booted(): void
    {
        static::creating(function (Tournament $tournament): void {
            if (! filled($tournament->public_id)) {
                $tournament->public_id = (string) Str::uuid();
            }
        });
    }

    protected function casts(): array
    {
        return [
            'start_date' => 'date',
            'end_date' => 'date',
            'status' => TournamentStatus::class,
            'closed_at' => 'datetime',
            'published_at' => 'datetime',
            'table_assignment_paused_at' => 'datetime',
        ];
    }

    public function isPublished(): bool
    {
        return $this->published_at !== null;
    }

    public function competitions(): HasMany
    {
        return $this->hasMany(Competition::class);
    }

    public function isTableAssignmentPaused(): bool
    {
        return $this->table_assignment_paused_at !== null;
    }

    public function playingTables(): HasMany
    {
        return $this->hasMany(PlayingTable::class)
            ->orderBy('sort_order')
            ->orderBy('number');
    }
}
