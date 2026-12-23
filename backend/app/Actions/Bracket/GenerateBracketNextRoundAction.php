<?php

namespace App\Actions\Bracket;

use App\Actions\Game\CreateGameAction;
use App\Data\Audit\AuditEntry;
use App\Enums\AuditAction;
use App\Enums\BracketGamePurpose;
use App\Enums\GameStatus;
use App\Enums\TeamTieStatus;
use App\Models\Bracket;
use App\Models\Game;
use App\Models\TeamTie;
use App\Support\Audit\AuditContextBuilder;
use App\Support\Audit\AuditLogger;
use App\Support\Bracket\BracketPodiumSupport;
use App\Support\Bracket\BracketPositionSupport;
use App\Support\Bracket\BracketRoundStructure;
use App\Support\Bracket\BracketSupport;
use App\Support\Game\GameFormatResolver;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class GenerateBracketNextRoundAction
{
    public function __construct(
        private readonly CreateGameAction $createGame,
        private readonly CreateBracketTeamTieAction $createBracketTeamTie,
        private readonly AuditLogger $auditLogger,
    ) {}

    public function __invoke(Bracket $bracket): Bracket
    {
        $bracket->loadMissing('competition.tournament');
        TournamentLifecycleGuard::ensureMutableForBracket($bracket);

        if ($bracket->competition?->isTeam()) {
            return $this->generateTeamNextRound($bracket);
        }

        return $this->generateGameNextRound($bracket);
    }

    private function generateGameNextRound(Bracket $bracket): Bracket
    {
        $currentRound = (int) $bracket->games()->mainBracket()->max('bracket_round');

        if ($currentRound === 0) {
            throw ValidationException::withMessages([
                'bracket' => ['El cuadro eliminatorio no tiene partidos.'],
            ]);
        }

        $currentRoundGames = $bracket->games()
            ->mainBracket()
            ->where('bracket_round', $currentRound)
            ->orderBy('bracket_match')
            ->get();

        if ($currentRoundGames->isEmpty()) {
            throw ValidationException::withMessages([
                'bracket' => ['El cuadro eliminatorio no tiene partidos.'],
            ]);
        }

        $gamesByMatch = $this->structuralRoundMatches(
            $bracket,
            $currentRoundGames,
            $currentRound,
            'partido',
        );
        $expectedMatchCount = $gamesByMatch->count();

        if ($expectedMatchCount === 1) {
            $finalGame = $gamesByMatch->first();

            if (
                $finalGame !== null
                && $finalGame->status === GameStatus::Finished
                && $finalGame->winner_entry_id !== null
            ) {
                throw ValidationException::withMessages([
                    'bracket' => ['El cuadro eliminatorio ya finalizó.'],
                ]);
            }
        }

        $hasUnfinishedGames = $currentRoundGames
            ->contains(fn ($game) => $game->status !== GameStatus::Finished || $game->winner_entry_id === null);

        if ($hasUnfinishedGames) {
            throw ValidationException::withMessages([
                'bracket' => ['La ronda actual todavía tiene partidos sin finalizar.'],
            ]);
        }

        $nextRound = $currentRound + 1;

        if ($bracket->games()->mainBracket()->where('bracket_round', $nextRound)->exists()) {
            throw ValidationException::withMessages([
                'bracket' => ['La ronda siguiente ya fue generada.'],
            ]);
        }

        $pairings = $this->structuralPairings($gamesByMatch);
        $roundLabel = BracketSupport::roundLabelFor($expectedMatchCount);
        $competitionId = (int) $bracket->competition_id;
        $competition = $bracket->competition()->firstOrFail();
        $matchFormat = GameFormatResolver::resolveForBracketRound($competition, $roundLabel);
        $shouldCreateThirdPlace = $roundLabel === 'Final'
            && BracketPodiumSupport::requiresPlayoffThirdPlace($competition, $bracket);

        return DB::transaction(function () use (
            $bracket,
            $pairings,
            $nextRound,
            $roundLabel,
            $competitionId,
            $competition,
            $matchFormat,
            $currentRound,
            $shouldCreateThirdPlace,
        ): Bracket {
            foreach ($pairings as $pairing) {
                ($this->createGame)([
                    'competition_id' => $competitionId,
                    'bracket_id' => $bracket->id,
                    'bracket_purpose' => BracketGamePurpose::Main,
                    'entry1_id' => $pairing['entry1Id'],
                    'entry2_id' => $pairing['entry2Id'],
                    'round' => $roundLabel,
                    'bracket_round' => $nextRound,
                    'bracket_match' => $pairing['bracketMatch'],
                    'is_bye' => false,
                    'best_of' => $matchFormat['best_of'],
                    'sets_to_win' => $matchFormat['sets_to_win'],
                ]);
            }

            $thirdPlaceGame = null;
            $thirdPlaceGameCreated = false;

            if ($shouldCreateThirdPlace) {
                $existingThirdPlace = BracketPodiumSupport::findThirdPlaceGame($bracket);

                if ($existingThirdPlace === null) {
                    $participants = BracketPodiumSupport::thirdPlaceParticipants($bracket);

                    if (count($participants) === 2) {
                        $thirdPlaceFormat = GameFormatResolver::resolveForBracketPurpose(
                            $competition,
                            BracketGamePurpose::ThirdPlace,
                        );

                        $thirdPlaceGame = ($this->createGame)([
                            'competition_id' => $competitionId,
                            'bracket_id' => $bracket->id,
                            'bracket_purpose' => BracketGamePurpose::ThirdPlace,
                            'entry1_id' => $participants[0]->id,
                            'entry2_id' => $participants[1]->id,
                            'round' => 'Tercer puesto',
                            'bracket_round' => null,
                            'bracket_match' => 1,
                            'is_bye' => false,
                            'best_of' => $thirdPlaceFormat['best_of'],
                            'sets_to_win' => $thirdPlaceFormat['sets_to_win'],
                        ]);
                        $thirdPlaceGameCreated = true;
                    }
                } else {
                    $thirdPlaceGame = $existingThirdPlace;
                }
            }

            $this->auditRoundAdvanced(
                bracket: $bracket,
                currentRound: $currentRound,
                nextRound: $nextRound,
                matchesCreated: count($pairings),
                winnersAdvanced: count($pairings) * 2,
                thirdPlaceCreated: $shouldCreateThirdPlace ? $thirdPlaceGameCreated : null,
                thirdPlaceId: $thirdPlaceGame?->id,
            );

            return $bracket->load(Bracket::overviewRelations($bracket->competition));
        });
    }

    private function generateTeamNextRound(Bracket $bracket): Bracket
    {
        $currentRound = (int) $bracket->teamTies()->mainBracket()->max('bracket_round');

        if ($currentRound === 0) {
            throw ValidationException::withMessages([
                'bracket' => ['El cuadro eliminatorio no tiene enfrentamientos.'],
            ]);
        }

        $currentRoundTeamTies = $bracket->teamTies()
            ->mainBracket()
            ->where('bracket_round', $currentRound)
            ->orderBy('bracket_match')
            ->get();

        if ($currentRoundTeamTies->isEmpty()) {
            throw ValidationException::withMessages([
                'bracket' => ['El cuadro eliminatorio no tiene enfrentamientos.'],
            ]);
        }

        $teamTiesByMatch = $this->structuralRoundMatches(
            $bracket,
            $currentRoundTeamTies,
            $currentRound,
            'enfrentamiento',
        );
        $expectedMatchCount = $teamTiesByMatch->count();

        if ($expectedMatchCount === 1) {
            $finalTeamTie = $teamTiesByMatch->first();

            if (
                $finalTeamTie !== null
                && $finalTeamTie->status === TeamTieStatus::Finished
                && $finalTeamTie->winner_entry_id !== null
            ) {
                throw ValidationException::withMessages([
                    'bracket' => ['El cuadro eliminatorio ya finalizó.'],
                ]);
            }
        }

        $hasUnfinishedTeamTies = $currentRoundTeamTies
            ->contains(fn ($teamTie) => $teamTie->status !== TeamTieStatus::Finished || $teamTie->winner_entry_id === null);

        if ($hasUnfinishedTeamTies) {
            throw ValidationException::withMessages([
                'bracket' => ['La ronda actual todavía tiene enfrentamientos sin finalizar.'],
            ]);
        }

        $nextRound = $currentRound + 1;

        if ($bracket->teamTies()->mainBracket()->where('bracket_round', $nextRound)->exists()) {
            throw ValidationException::withMessages([
                'bracket' => ['La ronda siguiente ya fue generada.'],
            ]);
        }

        $pairings = $this->structuralPairings($teamTiesByMatch);
        $roundLabel = BracketSupport::roundLabelFor($expectedMatchCount);
        $competition = $bracket->competition()->firstOrFail();
        $shouldCreateThirdPlace = $roundLabel === 'Final'
            && BracketPodiumSupport::requiresPlayoffThirdPlace($competition, $bracket);

        return DB::transaction(function () use (
            $bracket,
            $pairings,
            $nextRound,
            $roundLabel,
            $competition,
            $currentRound,
            $shouldCreateThirdPlace,
        ): Bracket {
            foreach ($pairings as $pairing) {
                ($this->createBracketTeamTie)(
                    competition: $competition,
                    bracket: $bracket,
                    entry1Id: $pairing['entry1Id'],
                    entry2Id: $pairing['entry2Id'],
                    bracketRound: $nextRound,
                    bracketMatch: $pairing['bracketMatch'],
                    bracketPurpose: BracketGamePurpose::Main,
                    roundLabel: $roundLabel,
                );
            }

            $thirdPlaceTeamTie = null;
            $thirdPlaceCreated = false;

            if ($shouldCreateThirdPlace) {
                $existingThirdPlace = BracketPodiumSupport::findThirdPlaceTeamTie($bracket);

                if ($existingThirdPlace === null) {
                    $participants = BracketPodiumSupport::thirdPlaceParticipants($bracket);

                    if (count($participants) === 2) {
                        $thirdPlaceTeamTie = $this->createBracketTeamTie->createThirdPlace(
                            competition: $competition,
                            bracket: $bracket,
                            entry1Id: $participants[0]->id,
                            entry2Id: $participants[1]->id,
                        );
                        $thirdPlaceCreated = true;
                    }
                } else {
                    $thirdPlaceTeamTie = $existingThirdPlace;
                }
            }

            $this->auditRoundAdvanced(
                bracket: $bracket,
                currentRound: $currentRound,
                nextRound: $nextRound,
                matchesCreated: count($pairings),
                winnersAdvanced: count($pairings) * 2,
                thirdPlaceCreated: $shouldCreateThirdPlace ? $thirdPlaceCreated : null,
                thirdPlaceId: $thirdPlaceTeamTie?->id,
                matchEntity: 'team_tie',
            );

            return $bracket->load(Bracket::overviewRelations($bracket->competition));
        });
    }

    /**
     * Valida la ronda actual contra la estructura de la llave y devuelve sus
     * partidos (o enfrentamientos) indexados por número de partido, del 1 al
     * esperado. La cantidad esperada sale de `bracket_size`, no de los registros
     * encontrados: cada posición debe tener un partido o un cruce vacío
     * registrado; un número ausente, repetido o fuera de rango se rechaza.
     *
     * Bloqueo transitorio (Etapa 2B.2c lo reemplazará): una ronda con cruces
     * vacíos todavía no puede avanzar, porque su posición en la ronda siguiente
     * quedaría con un solo participante o sin ninguno.
     *
     * @template TMatch of Game|TeamTie
     *
     * @param  Collection<int, TMatch>  $currentRoundMatches
     * @return Collection<int, TMatch>
     */
    private function structuralRoundMatches(
        Bracket $bracket,
        Collection $currentRoundMatches,
        int $currentRound,
        string $matchNoun,
    ): Collection {
        $emptyMatches = $bracket->emptyMatches()->get();

        // Un cruce vacío solo puede existir en una ronda ya generada.
        if ($emptyMatches->contains(fn ($emptyMatch): bool => (int) $emptyMatch->bracket_round > $currentRound)) {
            throw ValidationException::withMessages([
                'bracket' => ['El cuadro eliminatorio tiene cruces vacíos registrados en una ronda que todavía no fue generada.'],
            ]);
        }

        $structure = BracketRoundStructure::resolve(
            bracketSize: (int) $bracket->bracket_size,
            round: $currentRound,
            matches: $currentRoundMatches,
            emptyMatches: $emptyMatches
                ->filter(fn ($emptyMatch): bool => (int) $emptyMatch->bracket_round === $currentRound)
                ->values(),
            matchNoun: $matchNoun,
        );

        if ($structure->hasEmptyMatches()) {
            throw ValidationException::withMessages([
                'bracket' => [
                    sprintf(
                        'La ronda actual tiene cruces sin participantes por cupos vacantes (%s) y la llave todavía no admite avanzar desde ellos.',
                        implode(', ', array_map(
                            fn (int $matchNumber): string => sprintf('%s %d', $matchNoun, $matchNumber),
                            $structure->emptyMatchNumbers(),
                        )),
                    ),
                ],
            ]);
        }

        return $structure->matches();
    }

    /**
     * Cruces de la ronda siguiente según la geometría de la llave: el partido d
     * enfrenta al ganador del partido 2d-1 (lado 1) con el del partido 2d (lado 2).
     *
     * @param  Collection<int, Game|TeamTie>  $matchesByNumber
     * @return list<array{bracketMatch: int, entry1Id: int, entry2Id: int}>
     */
    private function structuralPairings(Collection $matchesByNumber): array
    {
        $pairings = [];
        $destinationCount = intdiv($matchesByNumber->count(), 2);

        for ($destinationMatch = 1; $destinationMatch <= $destinationCount; $destinationMatch++) {
            [$source1, $source2] = BracketPositionSupport::sourceMatchNumbers($destinationMatch);

            $pairings[] = [
                'bracketMatch' => $destinationMatch,
                'entry1Id' => (int) $matchesByNumber->get($source1)->winner_entry_id,
                'entry2Id' => (int) $matchesByNumber->get($source2)->winner_entry_id,
            ];
        }

        return $pairings;
    }

    private function auditRoundAdvanced(
        Bracket $bracket,
        int $currentRound,
        int $nextRound,
        int $matchesCreated,
        int $winnersAdvanced,
        ?bool $thirdPlaceCreated,
        ?int $thirdPlaceId,
        ?string $matchEntity = null,
    ): void {
        $auditSummary = [
            'source_round' => $currentRound,
            'generated_round' => $nextRound,
            'games_created' => $matchesCreated,
            'players_advanced' => $winnersAdvanced,
        ];

        if ($matchEntity !== null) {
            $auditSummary['match_entity'] = $matchEntity;
            $auditSummary['team_ties_created'] = $matchesCreated;
        }

        if ($thirdPlaceCreated !== null) {
            $auditSummary['third_place_game_created'] = $thirdPlaceCreated;
            $auditSummary['third_place_game_id'] = $thirdPlaceId;
            $auditSummary['third_place_team_tie_id'] = $thirdPlaceId;
        }

        $this->auditLogger->log(new AuditEntry(
            action: AuditAction::BRACKET_ROUND_ADVANCED,
            logName: 'bracket',
            subject: $bracket,
            context: AuditContextBuilder::fromBracket($bracket),
            old: [
                'current_round' => $currentRound,
            ],
            new: [
                'generated_round' => $nextRound,
            ],
            summary: $auditSummary,
        ));
    }
}
