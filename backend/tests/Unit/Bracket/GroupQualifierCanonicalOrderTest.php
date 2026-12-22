<?php

namespace Tests\Unit\Bracket;

use App\Data\Bracket\CanonicalGroupData;
use App\Data\Competition\GroupQualifierData;
use App\Models\Group;
use App\Support\Bracket\GroupQualifierCanonicalOrder;
use Illuminate\Support\Collection;
use InvalidArgumentException;
use Tests\TestCase;

class GroupQualifierCanonicalOrderTest extends TestCase
{
    public function test_all_groups_with_qualifiers_keep_count_and_order(): void
    {
        $structure = $this->structure(['A', 'B', 'C', 'D', 'E'], emptyLetters: []);

        $this->assertSame(5, $structure->count());
        $this->assertSame(['A', 'B', 'C', 'D', 'E'], $this->letters($structure));
        $this->assertSame([0, 1, 2, 3, 4], $structure->pluck('groupIndex')->all());
        $this->assertTrue($structure->every(fn (CanonicalGroupData $group): bool => $group->qualifiers->count() === 3));
    }

    public function test_matches_qualifier_derived_order_when_no_group_is_empty(): void
    {
        $groups = $this->makeGroups(['C', 'A', 'E', 'B', 'D']);
        $qualifiers = $this->qualifiers($groups, emptyLetters: []);

        $structural = GroupQualifierCanonicalOrder::structuralGroups($groups, $qualifiers)
            ->map(fn (CanonicalGroupData $group): int => $group->groupId)
            ->all();
        $derived = GroupQualifierCanonicalOrder::groups($qualifiers)
            ->map(fn (Collection $groupQualifiers): int => $groupQualifiers->first()->groupId)
            ->all();

        $this->assertSame($derived, $structural);
    }

    public function test_single_empty_group_is_kept_in_its_middle_position(): void
    {
        $structure = $this->structure(['A', 'B', 'C', 'D', 'E'], emptyLetters: ['C']);

        $this->assertSame(5, $structure->count());
        $this->assertSame('Grupo C', $structure[2]->groupName);
        $this->assertFalse($structure[2]->hasQualifiers());
        $this->assertSame(['A', 'B', 'C', 'D', 'E'], $this->letters($structure));
    }

    public function test_groups_after_an_empty_group_keep_their_index(): void
    {
        $structure = $this->structure(['A', 'B', 'C', 'D', 'E'], emptyLetters: ['B']);

        $this->assertSame(3, $structure[3]->groupIndex);
        $this->assertSame('Grupo D', $structure[3]->groupName);
        $this->assertSame('Grupo D', $structure[3]->qualifiers->first()->groupName);
        $this->assertSame('Grupo E', $structure[4]->qualifiers->first()->groupName);

        // El orden derivado de clasificados, en cambio, corre a D al índice 2.
        $derived = GroupQualifierCanonicalOrder::groups(
            $structure->flatMap(fn (CanonicalGroupData $group): Collection => $group->qualifiers),
        );
        $this->assertSame(4, $derived->count());
        $this->assertSame('Grupo D', $derived[2]->first()->groupName);
    }

    public function test_more_than_one_empty_group_is_kept(): void
    {
        $structure = $this->structure(['A', 'B', 'C', 'D', 'E'], emptyLetters: ['B', 'D']);

        $this->assertSame(5, $structure->count());
        $this->assertSame(
            ['Grupo B', 'Grupo D'],
            $structure->reject(fn (CanonicalGroupData $group): bool => $group->hasQualifiers())
                ->pluck('groupName')->values()->all(),
        );
    }

    public function test_empty_first_and_last_groups_are_kept(): void
    {
        $structure = $this->structure(['A', 'B', 'C', 'D'], emptyLetters: ['A', 'D']);

        $this->assertSame(4, $structure->count());
        $this->assertFalse($structure[0]->hasQualifiers());
        $this->assertFalse($structure[3]->hasQualifiers());
        $this->assertSame('Grupo B', $structure[1]->qualifiers->first()->groupName);
        $this->assertSame('Grupo C', $structure[2]->qualifiers->first()->groupName);
    }

    public function test_every_group_empty_keeps_the_universe(): void
    {
        $structure = $this->structure(['A', 'B'], emptyLetters: ['A', 'B']);

        $this->assertSame(2, $structure->count());
        $this->assertTrue($structure->every(fn (CanonicalGroupData $group): bool => ! $group->hasQualifiers()));
    }

    public function test_order_is_deterministic_regardless_of_input_order(): void
    {
        $groups = $this->makeGroups(['A', 'B', 'C', 'D', 'E']);
        $qualifiers = $this->qualifiers($groups, emptyLetters: ['C']);

        $first = GroupQualifierCanonicalOrder::structuralGroups($groups, $qualifiers);
        $second = GroupQualifierCanonicalOrder::structuralGroups(
            $groups->reverse()->values(),
            $qualifiers->reverse()->values(),
        );

        $this->assertSame(
            $first->map(fn (CanonicalGroupData $group): array => [$group->groupIndex, $group->groupId])->all(),
            $second->map(fn (CanonicalGroupData $group): array => [$group->groupIndex, $group->groupId])->all(),
        );
        $this->assertSame(
            $first->map(fn (CanonicalGroupData $group): array => $group->qualifiers->pluck('competitionEntryId')->sort()->values()->all())->all(),
            $second->map(fn (CanonicalGroupData $group): array => $group->qualifiers->pluck('competitionEntryId')->sort()->values()->all())->all(),
        );
    }

    public function test_rejects_qualifiers_from_groups_outside_the_universe(): void
    {
        $groups = $this->makeGroups(['A', 'B']);
        $qualifiers = $this->qualifiers($this->makeGroups(['A', 'B', 'C']), emptyLetters: []);

        $this->expectException(InvalidArgumentException::class);

        GroupQualifierCanonicalOrder::structuralGroups($groups, $qualifiers);
    }

    /**
     * @param  list<string>  $letters
     * @param  list<string>  $emptyLetters
     * @return Collection<int, CanonicalGroupData>
     */
    private function structure(array $letters, array $emptyLetters): Collection
    {
        $groups = $this->makeGroups($letters);

        return GroupQualifierCanonicalOrder::structuralGroups($groups, $this->qualifiers($groups, $emptyLetters));
    }

    /**
     * Grupos en memoria con ids no correlativos al nombre, para que el orden
     * dependa del nombre y no del id.
     *
     * @param  list<string>  $letters
     * @return Collection<int, Group>
     */
    private function makeGroups(array $letters): Collection
    {
        return collect($letters)->map(function (string $letter): Group {
            $group = new Group;
            $group->forceFill([
                'id' => 100 - (ord($letter) - ord('A')),
                'name' => 'Grupo '.$letter,
            ]);

            return $group;
        });
    }

    /**
     * Tres clasificados por cada grupo no vacío.
     *
     * @param  Collection<int, Group>  $groups
     * @param  list<string>  $emptyLetters
     * @return Collection<int, GroupQualifierData>
     */
    private function qualifiers(Collection $groups, array $emptyLetters): Collection
    {
        return $groups
            ->reject(fn (Group $group): bool => in_array(substr($group->name, -1), $emptyLetters, true))
            ->flatMap(fn (Group $group): array => array_map(
                fn (int $position): GroupQualifierData => new GroupQualifierData(
                    competitionEntryId: ($group->id * 10) + $position,
                    displayName: sprintf('%s %d', $group->name, $position),
                    members: [],
                    playerId: null,
                    playerName: null,
                    groupId: (int) $group->id,
                    groupName: (string) $group->name,
                    groupPosition: $position,
                    won: 3 - $position,
                    lost: $position - 1,
                ),
                [1, 2, 3],
            ))
            ->values();
    }

    /**
     * @param  Collection<int, CanonicalGroupData>  $structure
     * @return list<string>
     */
    private function letters(Collection $structure): array
    {
        return $structure->map(fn (CanonicalGroupData $group): string => substr($group->groupName, -1))->all();
    }
}
