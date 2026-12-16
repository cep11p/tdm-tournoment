<?php

namespace App\Http\Resources\Tournament;

use App\Enums\TournamentStatus;
use App\Support\Tournament\PublicTournamentPresentation;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class PublicTournamentResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        $status = $this->status instanceof TournamentStatus
            ? $this->status
            : (string) $this->status;

        return [
            'public_id' => $this->public_id,
            'name' => $this->name,
            'location' => $this->location,
            'start_date' => optional($this->start_date)->toDateString(),
            'end_date' => optional($this->end_date)->toDateString(),
            'status' => PublicTournamentPresentation::status($status),
        ];
    }
}
