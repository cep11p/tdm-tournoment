<?php

namespace Tests\Feature\Bracket;

use App\Enums\AuditAction;
use App\Models\Bracket;
use App\Models\BracketEntryOrigin;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\Game;
use App\Models\Group;
use App\Support\Bracket\GroupKnockoutDrawTemplateCatalog;
use App\Support\Bracket\GroupKnockoutDrawTemplateResolver;
use App\Support\Bracket\GroupQualifiersCollector;
use Spatie\Activitylog\Models\Activity;
use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

/**
 * La estructura de la llave depende de los grupos reales y de la cantidad
 * configurada de clasificados; un grupo sin clasificados elegibles no
 * desaparece del universo. Con dos clasificados por grupo sus cupos quedan
 * vacantes y el rival avanza por BYE (detalle en BracketTwoQualifierVacanciesTest);
 * con tres clasificados por grupo la generación todavía se rechaza.
 */
class BracketGroupStructureUniverseTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    private const VACANCY_MESSAGE_ONE = 'No se puede generar el cuadro eliminatorio: el grupo "%s" no tiene clasificados elegibles y la llave todavía no admite cupos vacantes.';

    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders($this->authHeaders(['organizer']));
    }

    // --- Dos clasificados por grupo ---

    public function test_two_groups_with_two_qualifiers_keep_existing_cross_pairing(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B'], 3);

        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();

        $this->assertSame([
            1 => [$groups['A'][0]->id, $groups['B'][1]->id],
            2 => [$groups['B'][0]->id, $groups['A'][1]->id],
        ], $this->firstRoundPairs($competition));
    }

    public function test_two_groups_with_two_qualifiers_and_one_empty_group_keep_semifinals_instead_of_direct_final(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B'], 3, emptyGroups: ['B']);

        // Antes el Grupo B desaparecía y se generaba directamente la final A1 vs A2.
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();

        $bracket = Bracket::query()->where('competition_id', $competition->id)->sole();
        $this->assertSame(4, (int) $bracket->bracket_size);
        $this->assertSame(2, (int) $bracket->byes_count);
        $this->assertSame([
            1 => [$groups['A'][0]->id, null],
            2 => [$groups['A'][1]->id, null],
        ], $this->firstRoundPairs($competition));
    }

    public function test_four_groups_with_two_qualifiers_and_one_empty_group_keep_four_groups(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3, emptyGroups: ['C']);

        // Antes el grupo vacío desaparecía y el armado veía 3 grupos.
        $context->createBracket($competition, qualifiedPerGroup: 2)->assertCreated();

        $bracket = Bracket::query()->where('competition_id', $competition->id)->sole();
        $this->assertSame(8, (int) $bracket->bracket_size);
        $this->assertSame(2, (int) $bracket->byes_count);
        $this->assertSame([
            1 => [$groups['A'][0]->id, $groups['D'][1]->id],
            2 => [$groups['B'][0]->id, null],
            3 => [$groups['B'][1]->id, null],
            4 => [$groups['D'][0]->id, $groups['A'][1]->id],
        ], $this->firstRoundPairs($competition));
    }

    // --- Tres clasificados por grupo ---

    public function test_five_complete_groups_with_three_qualifiers_use_five_group_template(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D', 'E'], 3);
        $competition->update(['qualified_per_group' => 3]);

        $expected = app(GroupKnockoutDrawTemplateResolver::class)->resolve(
            GroupKnockoutDrawTemplateCatalog::forGroupCount(5),
            app(GroupQualifiersCollector::class)->collect($competition->fresh()),
        );

        $context->createBracket($competition)->assertCreated();

        $bracket = Bracket::query()->where('competition_id', $competition->id)->sole();
        $this->assertSame($expected->bracketSize, (int) $bracket->bracket_size);

        $expectedPairs = [];
        foreach ($expected->matches as $match) {
            $expectedPairs[$match->bracketMatch] = [$match->entry1Id, $match->entry2Id];
        }
        $this->assertSame($expectedPairs, $this->firstRoundPairs($competition));
    }

    public function test_five_groups_with_three_qualifiers_and_middle_empty_group_do_not_fall_back_to_four_group_template(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D', 'E'], 3, emptyGroups: ['C']);

        $context->createBracket($competition, qualifiedPerGroup: 3)
            ->assertUnprocessable()
            ->assertJsonPath('errors.qualified_per_group.0', sprintf(self::VACANCY_MESSAGE_ONE, 'Grupo C'));

        $this->assertNothingPersisted($competition);
    }

    public function test_five_groups_with_three_qualifiers_and_empty_first_and_last_groups_are_rejected(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D', 'E'], 3, emptyGroups: ['A', 'E']);

        $context->createBracket($competition, qualifiedPerGroup: 3)
            ->assertUnprocessable()
            ->assertJsonPath(
                'errors.qualified_per_group.0',
                'No se puede generar el cuadro eliminatorio: los grupos "Grupo A", "Grupo E" no tienen clasificados elegibles y la llave todavía no admite cupos vacantes.',
            );

        $this->assertNothingPersisted($competition);
    }

    public function test_two_groups_with_three_qualifiers_and_one_empty_group_are_rejected_on_direct_draw(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B'], 3, emptyGroups: ['B']);

        // Antes el armado directo enfrentaba entre sí a los tres del grupo A.
        $context->createBracket($competition, qualifiedPerGroup: 3)
            ->assertUnprocessable()
            ->assertJsonPath('errors.qualified_per_group.0', sprintf(self::VACANCY_MESSAGE_ONE, 'Grupo B'));

        $this->assertNothingPersisted($competition);
    }

    // --- Un clasificado por grupo ---

    public function test_one_qualifier_per_group_with_complete_groups_is_unchanged(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D'], 3);

        $context->createBracket($competition, qualifiedPerGroup: 1)->assertCreated();

        $bracket = Bracket::query()->where('competition_id', $competition->id)->sole();
        $this->assertSame(4, (int) $bracket->bracket_size);
        $this->assertEqualsCanonicalizing(
            [$groups['A'][0]->id, $groups['B'][0]->id, $groups['C'][0]->id, $groups['D'][0]->id],
            $this->bracketEntryIds($competition),
        );
    }

    public function test_one_qualifier_per_group_still_accepts_an_empty_group(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $groups = $this->createGroupPhase($context, $competition, ['A', 'B', 'C'], 3, emptyGroups: ['B']);

        $context->createBracket($competition, qualifiedPerGroup: 1)->assertCreated();

        $this->assertEqualsCanonicalizing(
            [$groups['A'][0]->id, $groups['C'][0]->id],
            $this->bracketEntryIds($competition),
        );
    }

    // --- Atomicidad ---

    public function test_rejected_generation_leaves_no_partial_bracket_and_allows_retry(): void
    {
        $context = $this->tournamentContext();
        $competition = $context->createCompetition();
        $this->createGroupPhase($context, $competition, ['A', 'B', 'C', 'D', 'E'], 3, emptyGroups: ['C']);
        $gamesBefore = Game::query()->where('competition_id', $competition->id)->pluck('id')->sort()->values()->all();
        Activity::query()->delete();

        $context->createBracket($competition, qualifiedPerGroup: 3)->assertUnprocessable();
        $context->createBracket($competition, qualifiedPerGroup: 3)->assertUnprocessable();

        $this->assertNothingPersisted($competition);
        $this->assertSame(
            $gamesBefore,
            Game::query()->where('competition_id', $competition->id)->pluck('id')->sort()->values()->all(),
        );
        $this->assertSame(0, Activity::query()->count());

        // La competencia sigue habilitada: con un clasificado por grupo se genera normalmente.
        $context->createBracket($competition, qualifiedPerGroup: 1)->assertCreated();
        $this->assertSame(1, Bracket::query()->where('competition_id', $competition->id)->count());
    }

    /**
     * Crea grupos "Grupo <letra>" con $size inscripciones cada uno. Los grupos
     * completos juegan su round robin en orden de inscripción (el primero gana
     * todo); los de $emptyGroups quedan con todos sus integrantes descalificados.
     *
     * @param  list<string>  $letters
     * @param  list<string>  $emptyGroups
     * @return array<string, list<CompetitionEntry>>
     */
    private function createGroupPhase(
        TournamentTestContext $context,
        Competition $competition,
        array $letters,
        int $size,
        array $emptyGroups = [],
    ): array {
        $players = $context->createPlayers(count($letters) * $size);
        $entriesByGroup = [];

        foreach ($letters as $groupIndex => $letter) {
            $entries = array_map(
                fn ($player): CompetitionEntry => $context->registerPlayer($competition, $player),
                array_slice($players, $groupIndex * $size, $size),
            );
            $group = $context->createGroupWithEntries($competition, $entries, 'Grupo '.$letter);
            $entriesByGroup[$letter] = $entries;

            if (in_array($letter, $emptyGroups, true)) {
                foreach ($entries as $entry) {
                    $this->postJson($context->apiUrl("groups/{$group->id}/player-status"), [
                        'competition_entry_id' => $entry->id,
                        'status' => 'disqualified',
                    ])->assertCreated();
                }

                continue;
            }

            $context->generateRoundRobin($group)->assertCreated();
            $this->finishInRankOrder($context, $group, $entries);
        }

        return $entriesByGroup;
    }

    /**
     * @param  list<CompetitionEntry>  $entriesInRankOrder
     */
    private function finishInRankOrder(TournamentTestContext $context, Group $group, array $entriesInRankOrder): void
    {
        $rank = array_flip(array_map(fn (CompetitionEntry $entry): int => $entry->id, $entriesInRankOrder));

        foreach ($group->games()->get() as $game) {
            $winnerEntryId = $rank[(int) $game->entry1_id] < $rank[(int) $game->entry2_id]
                ? (int) $game->entry1_id
                : (int) $game->entry2_id;

            $context->finishGameByEntry($game, $winnerEntryId);
        }
    }

    /**
     * @return array<int, array{int, int|null}>
     */
    private function firstRoundPairs(Competition $competition): array
    {
        $bracket = Bracket::query()->where('competition_id', $competition->id)->sole();

        return Game::query()
            ->where('bracket_id', $bracket->id)
            ->where('bracket_round', 1)
            ->orderBy('bracket_match')
            ->get()
            ->mapWithKeys(fn (Game $game): array => [
                (int) $game->bracket_match => [
                    (int) $game->entry1_id,
                    $game->entry2_id === null ? null : (int) $game->entry2_id,
                ],
            ])
            ->all();
    }

    /**
     * @return list<int>
     */
    private function bracketEntryIds(Competition $competition): array
    {
        return collect($this->firstRoundPairs($competition))
            ->flatten()
            ->filter()
            ->map(fn ($entryId): int => (int) $entryId)
            ->values()
            ->all();
    }

    private function assertNothingPersisted(Competition $competition): void
    {
        $this->assertSame(0, Bracket::query()->where('competition_id', $competition->id)->count());
        $this->assertSame(0, Game::query()
            ->where('competition_id', $competition->id)
            ->whereNotNull('bracket_id')
            ->count());
        $this->assertSame(0, BracketEntryOrigin::query()->count());
        $this->assertSame(0, Activity::query()
            ->where('description', AuditAction::BRACKET_CREATED->value)
            ->count());
    }
}
