<?php

namespace App\Support\Competition;

use App\Enums\CompetitionFinalStandingSource;
use App\Enums\ThirdPlaceMode;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\CompetitionFinalStanding;
use Illuminate\Support\Collection;

final class PublicCompetitionResultsProjector
{
    /**
     * @param  Collection<int, CompetitionFinalStanding>  $standings
     * @return array<string, mixed>
     */
    public function project(Competition $competition, Collection $standings): array
    {
        if ($standings->isEmpty()) {
            $this->fail('sin_filas');
        }

        $mode = $this->mode($competition);
        $rows = [];

        foreach ($standings as $standing) {
            $rows[] = $this->row($competition, $standing);
        }

        $entryIds = array_column($rows, 'entry_id');

        if (count($entryIds) !== count(array_unique($entryIds))) {
            $this->fail('plaza_repetida');
        }

        if (array_key_exists('participants_count', $competition->getAttributes())) {
            if ((int) $competition->participants_count !== count($rows)) {
                $this->fail('cobertura');
            }
        }

        $championId = $this->sole($rows, CompetitionFinalStandingSource::Final, 1);
        $runnerUpId = $this->sole($rows, CompetitionFinalStandingSource::Final, 2);

        if ($championId === null || $runnerUpId === null || $championId === $runnerUpId) {
            $this->fail('podio_incompleto');
        }

        [$thirdIds, $fourthId] = $this->thirdAndFourth($mode, $rows);
        $participants = $this->participants($rows);
        $known = array_column($participants, 'entry_id');

        foreach ([$championId, $runnerUpId, $fourthId, ...$thirdIds] as $entryId) {
            if ($entryId !== null && ! in_array($entryId, $known, true)) {
                $this->fail('referencia_podio');
            }
        }

        return [
            'available' => true,
            'third_place_mode' => [
                'code' => $mode->value,
                'label' => $mode->label(),
            ],
            'participants' => $participants,
            'podium' => [
                'champion_entry_id' => $championId,
                'runner_up_entry_id' => $runnerUpId,
                'third_place_entry_ids' => $thirdIds,
                'fourth_place_entry_id' => $fourthId,
            ],
            'standings' => $this->standings($rows),
        ];
    }

    /**
     * @return array{entry_id: int, position: int, position_range_end: int, tied: bool, source: CompetitionFinalStandingSource, name: string}
     */
    private function row(Competition $competition, CompetitionFinalStanding $standing): array
    {
        if ((int) $standing->competition_id !== (int) $competition->id) {
            $this->fail('fila_ajena');
        }

        $entry = $standing->entry;

        if (! $entry instanceof CompetitionEntry || (int) $entry->competition_id !== (int) $competition->id) {
            $this->fail('inscripcion_ausente');
        }

        $source = $standing->source instanceof CompetitionFinalStandingSource
            ? $standing->source
            : CompetitionFinalStandingSource::tryFrom((string) $standing->source);

        if ($source === null) {
            $this->fail('origen_desconocido');
        }

        $position = (int) $standing->position;
        $rangeEnd = (int) $standing->position_range_end;

        return [
            'entry_id' => (int) $entry->id,
            'position' => $position,
            'position_range_end' => $rangeEnd,
            'tied' => $position !== $rangeEnd,
            'source' => $source,
            'name' => $this->displayName($entry),
        ];
    }

    /**
     * @param  list<array{entry_id: int, position: int, position_range_end: int, tied: bool, source: CompetitionFinalStandingSource, name: string}>  $rows
     * @return array{0: list<int>, 1: int|null}
     */
    private function thirdAndFourth(ThirdPlaceMode $mode, array $rows): array
    {
        if ($mode === ThirdPlaceMode::None) {
            return [[], null];
        }

        if ($mode === ThirdPlaceMode::Playoff) {
            return $this->playoffPlaces($rows);
        }

        return [$this->sharedThirds($rows), null];
    }

    /**
     * @param  list<array{entry_id: int, position: int, position_range_end: int, tied: bool, source: CompetitionFinalStandingSource, name: string}>  $rows
     * @return list<int>
     */
    private function sharedThirds(array $rows): array
    {
        $band = array_values(array_filter(
            $rows,
            fn (array $row): bool => $row['source'] === CompetitionFinalStandingSource::Semifinal
                && $row['position'] === 3
                && $row['position_range_end'] === 4,
        ));

        if (count($band) > 2) {
            $this->fail('tercer_puesto_compartido_invalido');
        }

        // Un solo perdedor real, por un BYE, no alcanza para el podio.
        if (count($band) !== 2) {
            return [];
        }

        $this->sortByPresentation($band);

        return array_column($band, 'entry_id');
    }

    /**
     * @param  list<array{entry_id: int, position: int, position_range_end: int, tied: bool, source: CompetitionFinalStandingSource, name: string}>  $rows
     * @return array{0: list<int>, 1: int|null}
     */
    private function playoffPlaces(array $rows): array
    {
        $playoffRows = array_values(array_filter(
            $rows,
            fn (array $row): bool => $row['source'] === CompetitionFinalStandingSource::ThirdPlacePlayoff,
        ));

        if ($playoffRows === []) {
            return [[], null];
        }

        $thirdId = $this->sole($rows, CompetitionFinalStandingSource::ThirdPlacePlayoff, 3);
        $fourthId = $this->sole($rows, CompetitionFinalStandingSource::ThirdPlacePlayoff, 4);

        if ($thirdId === null || $fourthId === null || count($playoffRows) !== 2) {
            $this->fail('tercer_puesto_incompleto');
        }

        return [[$thirdId], $fourthId];
    }

    /**
     * @param  list<array{entry_id: int, position: int, position_range_end: int, source: CompetitionFinalStandingSource}>  $rows
     */
    private function sole(array $rows, CompetitionFinalStandingSource $source, int $position): ?int
    {
        $matches = array_values(array_filter(
            $rows,
            fn (array $row): bool => $row['source'] === $source
                && $row['position'] === $position
                && $row['position_range_end'] === $position,
        ));

        if (count($matches) > 1) {
            $this->fail('plaza_repetida');
        }

        return $matches[0]['entry_id'] ?? null;
    }

    /**
     * @param  list<array{entry_id: int, name: string}>  $rows
     * @return list<array{entry_id: int, display_name: string}>
     */
    private function participants(array $rows): array
    {
        $participants = array_map(
            fn (array $row): array => [
                'entry_id' => $row['entry_id'],
                'display_name' => $row['name'],
            ],
            $rows,
        );

        usort(
            $participants,
            fn (array $left, array $right): int => $left['entry_id'] <=> $right['entry_id'],
        );

        return $participants;
    }

    /**
     * @param  list<array{entry_id: int, position: int, position_range_end: int, tied: bool, name: string}>  $rows
     * @return list<array{entry_id: int, position: int, position_range_end: int, tied: bool}>
     */
    private function standings(array $rows): array
    {
        $this->sortByPresentation($rows);

        return array_map(
            fn (array $row): array => [
                'entry_id' => $row['entry_id'],
                'position' => $row['position'],
                'position_range_end' => $row['position_range_end'],
                'tied' => $row['tied'],
            ],
            $rows,
        );
    }

    /**
     * @param  list<array{position: int, name: string, entry_id: int}>  $rows
     */
    private function sortByPresentation(array &$rows): void
    {
        usort(
            $rows,
            fn (array $left, array $right): int => [
                $left['position'],
                mb_strtolower($left['name']),
                $left['entry_id'],
            ] <=> [
                $right['position'],
                mb_strtolower($right['name']),
                $right['entry_id'],
            ],
        );
    }

    private function mode(Competition $competition): ThirdPlaceMode
    {
        if ($competition->third_place_mode instanceof ThirdPlaceMode) {
            return $competition->third_place_mode;
        }

        $mode = ThirdPlaceMode::tryFrom((string) $competition->third_place_mode);

        if ($mode === null) {
            $this->fail('modo_desconocido');
        }

        return $mode;
    }

    private function displayName(CompetitionEntry $entry): string
    {
        return $entry->members
            ->sortBy(fn ($member): array => [(int) $member->member_order, (int) $member->id])
            ->map(function ($member): string {
                $player = $member->player;

                if ($player === null) {
                    return '';
                }

                return trim($player->first_name.' '.$player->last_name);
            })
            ->filter(fn (string $name): bool => $name !== '')
            ->implode(' / ');
    }

    private function fail(string $reason): never
    {
        throw new InconsistentPublicResults($reason);
    }
}
