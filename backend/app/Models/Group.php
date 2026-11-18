<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Group extends Model
{
    use HasFactory;

    protected $guarded = [];

    protected function casts(): array
    {
        return [
            'table_queued_at' => 'datetime',
            'table_assigned_at' => 'datetime',
            'check_in_exception_at' => 'datetime',
        ];
    }

    public function hasCheckInException(): bool
    {
        return $this->check_in_exception_at !== null;
    }

    public function competition(): BelongsTo
    {
        return $this->belongsTo(Competition::class);
    }

    /**
     * Mesa asignada mientras el grupo juega (TABLES-3).
     */
    public function playingTable(): BelongsTo
    {
        return $this->belongsTo(PlayingTable::class);
    }

    public function checkInExceptionBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'check_in_exception_by');
    }

    public function groupEntries(): HasMany
    {
        return $this->hasMany(GroupEntry::class);
    }

    public function games(): HasMany
    {
        return $this->hasMany(Game::class);
    }

    public function manualTiebreaks(): HasMany
    {
        return $this->hasMany(GroupManualTiebreak::class);
    }

    public function teamTies(): HasMany
    {
        return $this->hasMany(TeamTie::class);
    }
}
