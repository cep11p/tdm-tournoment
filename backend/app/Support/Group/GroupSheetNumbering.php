<?php

namespace App\Support\Group;

use App\Models\Group;
use InvalidArgumentException;

final class GroupSheetNumbering
{
    /**
     * Asigna números de planilla 1..N según sheet_position ASC.
     *
     * sheet_position es el orden persistido; el número visible es consecutivo
     * sobre el conjunto que se numera en ese momento.
     *
     * @param  array<int, int>  $sheetPositionByEntryId  competition_entry_id => sheet_position
     * @return array<int, int> competition_entry_id => sheet_number (1-based)
     */
    public static function forPositions(array $sheetPositionByEntryId): array
    {
        $positions = [];

        foreach ($sheetPositionByEntryId as $entryId => $position) {
            $positions[(int) $entryId] = (int) $position;
        }

        if (count($positions) !== count($sheetPositionByEntryId)) {
            throw new InvalidArgumentException(
                'Los competition_entry_id de planilla no pueden repetirse.',
            );
        }

        foreach ($positions as $position) {
            if ($position < 1) {
                throw new InvalidArgumentException(
                    'La posición de planilla debe ser un entero mayor o igual a 1.',
                );
            }
        }

        if (count($positions) !== count(array_unique($positions))) {
            throw new InvalidArgumentException(
                'Las posiciones de planilla no pueden repetirse dentro del grupo.',
            );
        }

        asort($positions, SORT_NUMERIC);

        $numbers = [];
        $sheetNumber = 1;

        foreach ($positions as $entryId => $position) {
            $numbers[$entryId] = $sheetNumber;
            $sheetNumber++;
        }

        return $numbers;
    }

    /**
     * @param  list<int>|null  $onlyEntryIds
     * @return array<int, int> competition_entry_id => sheet_number (1-based)
     */
    public static function forGroup(Group $group, ?array $onlyEntryIds = null): array
    {
        $positions = $group->groupEntries()
            ->get(['competition_entry_id', 'sheet_position'])
            ->mapWithKeys(fn ($entry): array => [
                (int) $entry->competition_entry_id => (int) $entry->sheet_position,
            ])
            ->all();

        if ($onlyEntryIds === null) {
            return self::forPositions($positions);
        }

        $filtered = [];

        foreach ($onlyEntryIds as $entryId) {
            $entryId = (int) $entryId;

            if (! array_key_exists($entryId, $positions)) {
                throw new InvalidArgumentException(
                    'La posición de planilla no está disponible para todas las participaciones.',
                );
            }

            $filtered[$entryId] = $positions[$entryId];
        }

        return self::forPositions($filtered);
    }
}
