<?php

namespace App\Http\Resources\Competition;

use App\Enums\CompetitionType;
use App\Enums\PublicCompetitionStage;
use App\Support\Competition\PublicCompetitionPresentation;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class PublicCompetitionSummaryResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        $type = $this->type instanceof CompetitionType
            ? $this->type->value
            : (string) $this->type;

        $presentation = PublicCompetitionPresentation::present($this->resource);
        $stage = $presentation['stage'];

        return [
            'id' => $this->id,
            'name' => $this->name,
            'type' => $type,
            'status' => [
                'code' => $presentation['status']->value,
                'label' => $presentation['status']->label(),
            ],
            'stage' => $stage instanceof PublicCompetitionStage ? [
                'code' => $stage->value,
                'label' => $stage->label(),
            ] : null,
            'participants_count' => (int) ($this->participants_count ?? 0),
        ];
    }
}
