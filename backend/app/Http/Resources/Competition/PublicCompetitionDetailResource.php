<?php

namespace App\Http\Resources\Competition;

use App\Enums\CompetitionFormat;
use App\Enums\CompetitionType;
use App\Enums\ThirdPlaceMode;
use App\Support\Competition\PublicCompetitionPresentation;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class PublicCompetitionDetailResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        $type = $this->type instanceof CompetitionType
            ? $this->type->value
            : (string) $this->type;

        $format = $this->format instanceof CompetitionFormat
            ? $this->format->normalized()
            : CompetitionFormat::from((string) $this->format)->normalized();

        $presentation = PublicCompetitionPresentation::present($this->resource);
        $stage = $presentation['stage'];

        return [
            'id' => $this->id,
            'name' => $this->name,
            'type' => $type,
            'category' => $this->categoryName(),
            'status' => [
                'code' => $presentation['status']->value,
                'label' => $presentation['status']->label(),
            ],
            'stage' => $stage === null ? null : [
                'code' => $stage->value,
                'label' => $stage->label(),
            ],
            'participants_count' => (int) ($this->participants_count ?? 0),
            'format' => [
                'code' => $format->value,
                'label' => $format->label(),
                'has_group_stage' => $format->hasGroupStage(),
            ],
            'rules' => $this->rules($format),
        ];
    }

    private function categoryName(): ?string
    {
        $name = trim((string) ($this->categoryModel?->name ?? ''));

        return $name === '' ? null : $name;
    }

    /**
     * @return array<string, mixed>
     */
    private function rules(CompetitionFormat $format): array
    {
        $rules = [];
        $this->putStoredInt($rules, 'points_per_set');

        if ($format->hasGroupStage()) {
            $this->putStoredInt($rules, 'group_stage_best_of');
            $this->putStoredInt($rules, 'qualified_per_group');
        }

        $this->putStoredInt($rules, 'knockout_stage_best_of');
        $this->putStoredInt($rules, 'semifinal_best_of');
        $this->putStoredInt($rules, 'final_best_of');

        $thirdPlace = $this->third_place_mode instanceof ThirdPlaceMode
            ? $this->third_place_mode
            : ThirdPlaceMode::from((string) $this->third_place_mode);

        $rules['third_place_mode'] = [
            'code' => $thirdPlace->value,
            'label' => $thirdPlace->label(),
        ];

        return $rules;
    }

    /**
     * @param  array<string, mixed>  $rules
     */
    private function putStoredInt(array &$rules, string $attribute): void
    {
        $stored = $this->resource->getAttributes();

        if (! array_key_exists($attribute, $stored) || $stored[$attribute] === null) {
            return;
        }

        $rules[$attribute] = (int) $stored[$attribute];
    }
}
