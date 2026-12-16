<?php

namespace App\Support\Competition;

use App\Enums\CompetitionFormat;
use App\Enums\PublicCompetitionStage;
use App\Enums\PublicCompetitionStatus;
use App\Enums\TournamentStatus;
use App\Models\Competition;
use UnexpectedValueException;

final class PublicCompetitionPresentation
{
    /**
     * @return array{status: PublicCompetitionStatus, stage: PublicCompetitionStage|null}
     */
    public static function present(Competition $competition): array
    {
        $resolved = CompetitionStatusResolver::resolve($competition);

        if (self::isNotPlayed($competition, $resolved['code'])) {
            return [
                'status' => PublicCompetitionStatus::NotPlayed,
                'stage' => null,
            ];
        }

        $format = $competition->format instanceof CompetitionFormat
            ? $competition->format
            : CompetitionFormat::from((string) $competition->format);

        return self::map($resolved['code'], $format);
    }

    private static function isNotPlayed(Competition $competition, string $resolverCode): bool
    {
        if (! in_array($resolverCode, ['awaiting_registrations', 'no_groups', 'group_stage_pending'], true)) {
            return false;
        }

        if ($competition->tournament?->status !== TournamentStatus::Finished) {
            return false;
        }

        return self::count($competition, 'participants_count', 'registrations_count', 'entries') === 0
            && self::count($competition, 'games_count', 'games_count', 'games') === 0;
    }

    private static function count(Competition $competition, string $primary, string $secondary, string $relation): int
    {
        $attributes = $competition->getAttributes();

        if (array_key_exists($primary, $attributes)) {
            return (int) $attributes[$primary];
        }

        if (array_key_exists($secondary, $attributes)) {
            return (int) $attributes[$secondary];
        }

        return (int) $competition->{$relation}()->count();
    }

    /**
     * @return array{status: PublicCompetitionStatus, stage: PublicCompetitionStage|null}
     */
    private static function map(string $code, CompetitionFormat $format): array
    {
        [$status, $stage] = match ($code) {
            'awaiting_registrations', 'no_groups' => [PublicCompetitionStatus::Upcoming, null],
            'group_stage_pending' => [PublicCompetitionStatus::Upcoming, PublicCompetitionStage::GroupStage],
            'group_stage_in_progress', 'group_stage_attention_required' => [PublicCompetitionStatus::InProgress, PublicCompetitionStage::GroupStage],
            'ready_for_bracket' => $format->hasGroupStage()
                ? [PublicCompetitionStatus::InProgress, PublicCompetitionStage::AwaitingKnockout]
                : [PublicCompetitionStatus::Upcoming, PublicCompetitionStage::Knockout],
            'knockout_in_progress' => [PublicCompetitionStatus::InProgress, PublicCompetitionStage::Knockout],
            'completed' => [PublicCompetitionStatus::Completed, null],
            default => throw new UnexpectedValueException('Estado de competencia sin presentación pública: '.$code),
        };

        return [
            'status' => $status,
            'stage' => $stage,
        ];
    }
}
