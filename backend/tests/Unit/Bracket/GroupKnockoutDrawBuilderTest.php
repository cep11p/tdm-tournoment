<?php

namespace Tests\Unit\Bracket;

use App\Data\Bracket\CanonicalGroupData;
use App\Data\Bracket\GroupKnockoutDrawResult;
use App\Data\Competition\GroupQualifierData;
use App\Models\Group;
use App\Support\Bracket\BracketSupport;
use App\Support\Bracket\GroupKnockoutDrawBuilder;
use App\Support\Bracket\GroupQualifierCanonicalOrder;
use Illuminate\Support\Collection;
use Illuminate\Validation\ValidationException;
use Tests\TestCase;

class GroupKnockoutDrawBuilderTest extends TestCase
{
    public function test_builds_two_group_draw_as_a1_vs_b2_and_b1_vs_a2(): void
    {
        $qualifiers = collect([
            $this->qualifier(playerId: 1, groupId: 10, groupName: 'Grupo A', position: 1),
            $this->qualifier(playerId: 2, groupId: 10, groupName: 'Grupo A', position: 2),
            $this->qualifier(playerId: 3, groupId: 20, groupName: 'Grupo B', position: 1),
            $this->qualifier(playerId: 4, groupId: 20, groupName: 'Grupo B', position: 2),
        ]);

        $draw = app(GroupKnockoutDrawBuilder::class)->buildTwoQualifiersDraw(
            $this->structuralGroups($qualifiers),
        );

        $this->assertSame(4, $draw->bracketSize);
        $this->assertSame(0, $draw->byesCount);
        $this->assertSame('Semifinal', $draw->firstRoundLabel);
        $this->assertSame([1 => [1, 4], 2 => [3, 2]], $this->pairs($draw));
    }

    public function test_builds_four_group_draw_without_same_group_first_round_matches(): void
    {
        $qualifiers = $this->qualifiersForNamedGroups(['A', 'B', 'C', 'D'], qualifiedPerGroup: 2);

        $draw = app(GroupKnockoutDrawBuilder::class)->buildTwoQualifiersDraw(
            $this->structuralGroups($qualifiers),
        );

        $this->assertSame(8, $draw->bracketSize);
        $this->assertSame(0, $draw->byesCount);
        $this->assertSame([
            1 => [101, 402],
            2 => [201, 302],
            3 => [301, 202],
            4 => [401, 102],
        ], $this->pairs($draw));

        $groupByPlayer = $qualifiers->keyBy('playerId');

        foreach ($this->pairs($draw) as [$topPlayerId, $bottomPlayerId]) {
            $this->assertNotSame(
                $groupByPlayer[$topPlayerId]->groupId,
                $groupByPlayer[$bottomPlayerId]->groupId,
            );
        }
    }

    public function test_group_knockout_q2_does_not_use_global_record_for_byes_or_seeding(): void
    {
        $qualifiers = collect([
            $this->qualifier(playerId: 1, groupId: 10, groupName: 'Grupo A', position: 1, won: 1, lost: 0),
            $this->qualifier(playerId: 2, groupId: 10, groupName: 'Grupo A', position: 2, won: 2, lost: 0),
            $this->qualifier(playerId: 3, groupId: 20, groupName: 'Grupo B', position: 1, won: 0, lost: 1),
            $this->qualifier(playerId: 4, groupId: 20, groupName: 'Grupo B', position: 2, won: 1, lost: 1),
        ]);

        $draw = app(GroupKnockoutDrawBuilder::class)->buildTwoQualifiersDraw(
            $this->structuralGroups($qualifiers),
        );

        $this->assertSame([1 => [1, 4], 2 => [3, 2]], $this->pairs($draw));
    }

    public function test_rejects_q2_draw_when_group_count_is_not_power_of_two(): void
    {
        $qualifiers = $this->qualifiersForNamedGroups(['A', 'B', 'C'], qualifiedPerGroup: 2);

        $this->expectException(ValidationException::class);

        try {
            app(GroupKnockoutDrawBuilder::class)->buildTwoQualifiersDraw($this->structuralGroups($qualifiers));
        } catch (ValidationException $exception) {
            $this->assertSame(
                ['El cuadro eliminatorio requiere una cantidad de grupos potencia de 2 (actual: 3).'],
                $exception->errors()['qualified_per_group'],
            );

            throw $exception;
        }
    }

    public function test_q2_vacant_second_place_keeps_bracket_size_and_produces_one_bye(): void
    {
        $qualifiers = collect([
            $this->qualifier(playerId: 1, groupId: 10, groupName: 'Grupo A', position: 1),
            $this->qualifier(playerId: 2, groupId: 10, groupName: 'Grupo A', position: 2),
            $this->qualifier(playerId: 3, groupId: 20, groupName: 'Grupo B', position: 1),
        ]);

        $draw = app(GroupKnockoutDrawBuilder::class)->buildTwoQualifiersDraw(
            $this->structuralGroups($qualifiers),
        );

        $this->assertSame(4, $draw->bracketSize);
        $this->assertSame(1, $draw->byesCount);
        $this->assertSame([1 => [1, null], 2 => [3, 2]], $this->pairs($draw));
        $this->assertTrue($draw->matches[0]->isBye);
        $this->assertFalse($draw->matches[1]->isBye);
    }

    public function test_q2_empty_group_keeps_original_crosses_and_moves_side_two_participant_to_side_one(): void
    {
        $qualifiers = collect([
            $this->qualifier(playerId: 1, groupId: 10, groupName: 'Grupo A', position: 1),
            $this->qualifier(playerId: 2, groupId: 10, groupName: 'Grupo A', position: 2),
        ]);

        $draw = app(GroupKnockoutDrawBuilder::class)->buildTwoQualifiersDraw(
            $this->structuralGroups($qualifiers, emptyGroups: [20 => 'Grupo B']),
        );

        $this->assertSame(4, $draw->bracketSize);
        $this->assertSame(2, $draw->byesCount);
        // Partido 2 era B1 vs A2: A2 conserva el número de partido y pasa al lado 1.
        $this->assertSame([1 => [1, null], 2 => [2, null]], $this->pairs($draw));
        $this->assertTrue($draw->matches[0]->isBye);
        $this->assertTrue($draw->matches[1]->isBye);
    }

    public function test_q2_eight_groups_with_vacancies_keep_sixteen_positions(): void
    {
        $qualifiers = $this->qualifiersForNamedGroups(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], qualifiedPerGroup: 2)
            ->reject(fn (GroupQualifierData $qualifier): bool => in_array($qualifier->playerId, [302, 702], true))
            ->values();

        $draw = app(GroupKnockoutDrawBuilder::class)->buildTwoQualifiersDraw(
            $this->structuralGroups($qualifiers),
        );

        $this->assertSame(16, $draw->bracketSize);
        $this->assertSame(2, $draw->byesCount);
        $this->assertSame('8vos de final', $draw->firstRoundLabel);
        $this->assertSame([
            1 => [101, 802],
            2 => [201, null],
            3 => [301, 602],
            4 => [401, 502],
            5 => [501, 402],
            6 => [601, null],
            7 => [701, 202],
            8 => [801, 102],
        ], $this->pairs($draw));
    }

    public function test_q2_keeps_a_cross_with_both_sides_vacant_as_an_empty_position(): void
    {
        $qualifiers = $this->qualifiersForNamedGroups(['B', 'C', 'D'], qualifiedPerGroup: 2)
            ->reject(fn (GroupQualifierData $qualifier): bool => $qualifier->playerId === 302)
            ->values();

        $draw = app(GroupKnockoutDrawBuilder::class)->buildTwoQualifiersDraw(
            $this->structuralGroups($qualifiers, emptyGroups: [1 => 'Grupo A']),
        );

        // P1 (1° A vs 2° D) queda sin participantes; P4 (1° D vs 2° A) es BYE.
        $this->assertSame(8, $draw->bracketSize);
        $this->assertSame(1, $draw->byesCount);
        $this->assertSame('Cuartos de final', $draw->firstRoundLabel);
        $this->assertSame([1], $draw->emptyMatchNumbers);
        $this->assertSame([
            2 => [101, 202],
            3 => [201, 102],
            4 => [301, null],
        ], $this->pairs($draw));
    }

    public function test_q2_keeps_two_empty_positions_without_compacting_the_crosses(): void
    {
        $qualifiers = $this->qualifiersForNamedGroups(['B', 'C'], qualifiedPerGroup: 2);

        $draw = app(GroupKnockoutDrawBuilder::class)->buildTwoQualifiersDraw(
            $this->structuralGroups($qualifiers, emptyGroups: [1 => 'Grupo A', 900 => 'Grupo D']),
        );

        $this->assertSame(8, $draw->bracketSize);
        $this->assertSame(0, $draw->byesCount);
        $this->assertSame([1, 4], $draw->emptyMatchNumbers);
        $this->assertSame([
            2 => [101, 202],
            3 => [201, 102],
        ], $this->pairs($draw));
    }

    public function test_q2_complete_groups_have_no_empty_positions(): void
    {
        $qualifiers = $this->qualifiersForNamedGroups(['A', 'B', 'C', 'D'], qualifiedPerGroup: 2);

        $draw = app(GroupKnockoutDrawBuilder::class)->buildTwoQualifiersDraw(
            $this->structuralGroups($qualifiers),
        );

        $this->assertSame([], $draw->emptyMatchNumbers);
        $this->assertCount(4, $draw->matches);
    }

    public function test_builds_four_group_q3_draw_with_byes_for_first_places(): void
    {
        $qualifiers = $this->qualifiersForNamedGroups(['A', 'B', 'C', 'D'], qualifiedPerGroup: 3);
        $draw = app(GroupKnockoutDrawBuilder::class)->buildDraw($qualifiers, 3);

        $this->assertSame(16, $draw->bracketSize);
        $this->assertSame(4, $draw->byesCount);
        $this->assertSame(BracketSupport::PLAY_IN_ROUND_LABEL, $draw->firstRoundLabel);
        $this->assertCount(8, $draw->matches);

        $byeMatches = collect($draw->matches)->filter(fn ($match) => $match->isBye)->values();
        $this->assertCount(4, $byeMatches);

        $firstPlayerIds = $qualifiers
            ->filter(fn (GroupQualifierData $qualifier): bool => $qualifier->groupPosition === 1)
            ->pluck('playerId')
            ->all();

        foreach ($byeMatches as $byeMatch) {
            $this->assertContains($byeMatch->entry1Id, $firstPlayerIds);
            $this->assertNull($byeMatch->entry2Id);
        }
    }

    public function test_builds_four_group_q3_play_in_as_second_vs_third_from_different_groups(): void
    {
        $qualifiers = $this->qualifiersForNamedGroups(['A', 'B', 'C', 'D'], qualifiedPerGroup: 3);
        $draw = app(GroupKnockoutDrawBuilder::class)->buildDraw($qualifiers, 3);
        $groupByPlayer = $qualifiers->keyBy('playerId');

        $playInMatches = collect($draw->matches)->filter(fn ($match) => ! $match->isBye)->values();

        $this->assertCount(4, $playInMatches);

        $expectedPlayIns = [
            [102, 403],
            [202, 303],
            [302, 203],
            [402, 103],
        ];

        $actualPlayIns = $playInMatches
            ->map(fn ($match) => [$match->entry1Id, $match->entry2Id])
            ->values()
            ->all();

        $this->assertEqualsCanonicalizing($expectedPlayIns, $actualPlayIns);

        foreach ($playInMatches as $playInMatch) {
            $this->assertSame(2, $groupByPlayer[$playInMatch->entry1Id]->groupPosition);
            $this->assertSame(3, $groupByPlayer[$playInMatch->entry2Id]->groupPosition);
            $this->assertNotSame(
                $groupByPlayer[$playInMatch->entry1Id]->groupId,
                $groupByPlayer[$playInMatch->entry2Id]->groupId,
            );
        }
    }

    public function test_builds_four_group_q3_without_same_group_pairing_after_play_in(): void
    {
        $qualifiers = $this->qualifiersForNamedGroups(['A', 'B', 'C', 'D'], qualifiedPerGroup: 3);
        $draw = app(GroupKnockoutDrawBuilder::class)->buildDraw($qualifiers, 3);

        $this->assertDrawAvoidsSameGroupRoundTwoPairings($qualifiers, $draw);
    }

    public function test_builds_eight_group_q3_draw_with_eight_byes(): void
    {
        $qualifiers = $this->qualifiersForNamedGroups(
            ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
            qualifiedPerGroup: 3,
        );
        $draw = app(GroupKnockoutDrawBuilder::class)->buildDraw($qualifiers, 3);

        $this->assertSame(32, $draw->bracketSize);
        $this->assertSame(8, $draw->byesCount);
        $this->assertCount(16, $draw->matches);

        $byeMatches = collect($draw->matches)->filter(fn ($match) => $match->isBye);
        $playInMatches = collect($draw->matches)->filter(fn ($match) => ! $match->isBye);

        $this->assertCount(8, $byeMatches);
        $this->assertCount(8, $playInMatches);

        $this->assertDrawAvoidsSameGroupRoundTwoPairings($qualifiers, $draw);
    }

    public function test_rejects_q3_when_missing_third_place(): void
    {
        $qualifiers = collect([
            $this->qualifier(playerId: 101, groupId: 1, groupName: 'Grupo A', position: 1),
            $this->qualifier(playerId: 102, groupId: 1, groupName: 'Grupo A', position: 2),
            $this->qualifier(playerId: 201, groupId: 2, groupName: 'Grupo B', position: 1),
            $this->qualifier(playerId: 202, groupId: 2, groupName: 'Grupo B', position: 2),
            $this->qualifier(playerId: 203, groupId: 2, groupName: 'Grupo B', position: 3),
            $this->qualifier(playerId: 301, groupId: 3, groupName: 'Grupo C', position: 1),
            $this->qualifier(playerId: 302, groupId: 3, groupName: 'Grupo C', position: 2),
            $this->qualifier(playerId: 401, groupId: 4, groupName: 'Grupo D', position: 1),
            $this->qualifier(playerId: 402, groupId: 4, groupName: 'Grupo D', position: 2),
            $this->qualifier(playerId: 403, groupId: 4, groupName: 'Grupo D', position: 3),
        ]);

        $this->expectException(ValidationException::class);

        try {
            app(GroupKnockoutDrawBuilder::class)->buildDraw($qualifiers, 3);
        } catch (ValidationException $exception) {
            $this->assertArrayHasKey('qualified_per_group', $exception->errors());

            throw $exception;
        }
    }

    public function test_can_build_play_in_draw_returns_false_for_two_groups_with_q3(): void
    {
        $qualifiers = $this->qualifiersForNamedGroups(['A', 'B'], qualifiedPerGroup: 3);

        $this->assertFalse(
            app(GroupKnockoutDrawBuilder::class)->canBuildPlayInDraw($qualifiers, 3),
        );
    }

    public function test_can_build_play_in_draw_returns_true_for_four_groups_with_q3(): void
    {
        $qualifiers = $this->qualifiersForNamedGroups(['A', 'B', 'C', 'D'], qualifiedPerGroup: 3);

        $this->assertTrue(
            app(GroupKnockoutDrawBuilder::class)->canBuildPlayInDraw($qualifiers, 3),
        );
    }

    public function test_builds_direct_entry_ids_for_two_groups_with_q3(): void
    {
        $qualifiers = $this->qualifiersForNamedGroups(['A', 'B'], qualifiedPerGroup: 3);

        $entryIds = app(GroupKnockoutDrawBuilder::class)->buildDirectEntryIds($qualifiers, 3);

        $this->assertSame([101, 201, 102, 202, 103, 203], $entryIds);
    }

    public function test_build_draw_still_rejects_q3_when_compatible_assignment_does_not_exist(): void
    {
        $qualifiers = $this->qualifiersForNamedGroups(['A', 'B'], qualifiedPerGroup: 3);

        $this->expectException(ValidationException::class);

        try {
            app(GroupKnockoutDrawBuilder::class)->buildDraw($qualifiers, 3);
        } catch (ValidationException $exception) {
            $this->assertArrayHasKey('qualified_per_group', $exception->errors());

            throw $exception;
        }
    }

    /**
     * @return array<int, array{0: int, 1: int|null}>
     */
    private function pairs(GroupKnockoutDrawResult $draw): array
    {
        $pairs = [];

        foreach ($draw->matches as $match) {
            $pairs[$match->bracketMatch] = [$match->entry1Id, $match->entry2Id];
        }

        return $pairs;
    }

    /**
     * Universo estructural ordenado por nombre: los grupos de los clasificados
     * más los indicados en $emptyGroups (groupId => nombre) sin clasificados.
     *
     * @param  Collection<int, GroupQualifierData>  $qualifiers
     * @param  array<int, string>  $emptyGroups
     * @return Collection<int, CanonicalGroupData>
     */
    private function structuralGroups(Collection $qualifiers, array $emptyGroups = []): Collection
    {
        $groups = $qualifiers
            ->mapWithKeys(fn (GroupQualifierData $qualifier): array => [$qualifier->groupId => $qualifier->groupName])
            ->union($emptyGroups)
            ->map(fn (string $name, int $id): Group => (new Group)->forceFill(['id' => $id, 'name' => $name]))
            ->values();

        return GroupQualifierCanonicalOrder::structuralGroups($groups, $qualifiers);
    }

    /**
     * @param  list<string>  $groupNames
     * @return Collection<int, GroupQualifierData>
     */
    private function qualifiersForNamedGroups(array $groupNames, int $qualifiedPerGroup): Collection
    {
        $qualifiers = collect();

        foreach ($groupNames as $groupIndex => $groupName) {
            $groupId = ($groupIndex + 1) * 100;

            for ($position = 1; $position <= $qualifiedPerGroup; $position++) {
                $playerId = $groupId + $position;
                $qualifiers->push($this->qualifier(
                    playerId: $playerId,
                    groupId: $groupId,
                    groupName: 'Grupo '.$groupName,
                    position: $position,
                ));
            }
        }

        return $qualifiers;
    }

    private function assertDrawAvoidsSameGroupRoundTwoPairings(
        Collection $qualifiers,
        GroupKnockoutDrawResult $draw,
    ): void {
        $groupByPlayer = $qualifiers->keyBy('playerId');
        $matchesByNumber = collect($draw->matches)->keyBy('bracketMatch');

        for ($pairIndex = 0; $pairIndex < ($draw->byesCount); $pairIndex++) {
            $byeMatchNumber = ($pairIndex * 2) + 1;
            $playInMatchNumber = $byeMatchNumber + 1;

            $byeMatch = $matchesByNumber[$byeMatchNumber];
            $playInMatch = $matchesByNumber[$playInMatchNumber];

            $firstGroupId = $groupByPlayer[$byeMatch->entry1Id]->groupId;
            $playInGroupIds = [
                $groupByPlayer[$playInMatch->entry1Id]->groupId,
                $groupByPlayer[$playInMatch->entry2Id]->groupId,
            ];

            $this->assertNotContains($firstGroupId, $playInGroupIds);
        }
    }

    private function qualifier(
        int $playerId,
        int $groupId,
        string $groupName,
        int $position,
        int $won = 0,
        int $lost = 0,
    ): GroupQualifierData {
        return new GroupQualifierData(
            competitionEntryId: $playerId,
            displayName: sprintf('Jugador %d', $playerId),
            members: [[
                'id' => $playerId,
                'first_name' => 'Jugador',
                'last_name' => (string) $playerId,
                'nickname' => null,
            ]],
            playerId: $playerId,
            playerName: sprintf('Jugador %d', $playerId),
            groupId: $groupId,
            groupName: $groupName,
            groupPosition: $position,
            won: $won,
            lost: $lost,
        );
    }
}
