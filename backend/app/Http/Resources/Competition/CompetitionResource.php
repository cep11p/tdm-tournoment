<?php

namespace App\Http\Resources\Competition;

use App\Enums\CompetitionFormat;
use App\Enums\CompetitionType;
use App\Enums\ThirdPlaceMode;
use App\Enums\TournamentStatus;
use App\Http\Resources\TeamTie\TeamTieFormatResource;
use App\Support\Competition\CompetitionEntryGuard;
use App\Support\Competition\CompetitionResultResolver;
use App\Support\Competition\CompetitionStatusResolver;
use App\Support\Competition\CompetitionStructureGuard;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class CompetitionResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        $type = $this->type instanceof CompetitionType
            ? $this->type->value
            : (string) $this->type;

        $format = $this->format instanceof CompetitionFormat
            ? $this->format->value
            : (string) $this->format;

        $normalizedFormat = $this->format instanceof CompetitionFormat
            ? $this->format->normalized()
            : CompetitionFormat::from((string) $this->format)->normalized();

        $thirdPlaceMode = $this->third_place_mode instanceof ThirdPlaceMode
            ? $this->third_place_mode
            : ThirdPlaceMode::from((string) ($this->third_place_mode ?? ThirdPlaceMode::None->value));

        return [
            'id' => $this->id,
            'tournament_id' => $this->tournament_id,
            'tournament_status' => $this->tournamentStatus(),
            'name' => $this->name,
            'category' => $this->category,
            'category_id' => $this->category_id,
            'category_ref' => $this->whenLoaded('categoryModel', function () {
                if ($this->categoryModel === null) {
                    return null;
                }

                return [
                    'id' => $this->categoryModel->id,
                    'name' => $this->categoryModel->name,
                    'slug' => $this->categoryModel->slug,
                ];
            }),
            'type' => $type,
            'team_size' => $this->team_size,
            'team_tie_format_id' => $this->team_tie_format_id,
            'team_tie_format' => $this->whenLoaded('teamTieFormat', function () {
                if ($this->teamTieFormat === null) {
                    return null;
                }

                $this->teamTieFormat->loadMissing(['slots' => fn ($query) => $query->orderBy('slot_order')]);

                return (new TeamTieFormatResource($this->teamTieFormat))->resolve();
            }),
            'format' => $format,
            'format_label' => $normalizedFormat->label(),
            'has_group_stage' => $normalizedFormat->hasGroupStage(),
            'points_per_set' => $this->points_per_set,
            'group_stage_best_of' => $this->group_stage_best_of,
            'knockout_stage_best_of' => $this->knockout_stage_best_of,
            'semifinal_best_of' => $this->semifinal_best_of,
            'final_best_of' => $this->final_best_of,
            'third_place_mode' => $thirdPlaceMode->value,
            'third_place_mode_label' => $thirdPlaceMode->label(),
            'qualified_per_group' => $this->qualified_per_group,
            'is_structure_editable' => CompetitionStructureGuard::isStructureEditable($this->resource),
            'structure_lock_reason' => CompetitionStructureGuard::structureLockReason($this->resource),
            'is_registrations_editable' => CompetitionEntryGuard::isEditable($this->resource),
            'registrations_lock_reason' => CompetitionEntryGuard::lockReason($this->resource),
            'status_summary' => CompetitionStatusResolver::resolve($this->resource),
            'result_summary' => CompetitionResultResolver::resolve($this->resource),
            'registrations_count' => (int) ($this->registrations_count ?? 0),
            'games_count' => (int) ($this->games_count ?? 0),
            'team_ties_count' => (int) ($this->team_ties_count ?? 0),
            'finished_team_ties_count' => (int) ($this->finished_team_ties_count ?? 0),
            'created_at' => optional($this->created_at)->toISOString(),
            'updated_at' => optional($this->updated_at)->toISOString(),
        ];
    }

    private function tournamentStatus(): ?string
    {
        $this->resource->loadMissing('tournament:id,status');

        $status = $this->tournament?->status;

        if ($status instanceof TournamentStatus) {
            return $status->value;
        }

        return $status !== null ? (string) $status : null;
    }
}
