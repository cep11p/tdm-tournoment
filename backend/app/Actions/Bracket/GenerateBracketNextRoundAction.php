<?php

namespace App\Actions\Bracket;

use App\Actions\Game\CreateGameAction;
use App\Data\Audit\AuditEntry;
use App\Enums\AuditAction;
use App\Enums\BracketGamePurpose;
use App\Enums\GameStatus;
use App\Enums\TeamTieStatus;
use App\Models\Bracket;
use App\Models\BracketEmptyMatch;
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
    private const PAIRING_MATCH = 'match';

    private const PAIRING_BYE = 'bye';

    private const PAIRING_EMPTY = 'empty';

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

        $structure = $this->currentRoundStructure(
            $bracket,
            $currentRoundGames,
            $currentRound,
            'partido',
        );
        $expectedMatchCount = $structure->matchCount();

        if ($expectedMatchCount === 1) {
            $finalGame = $structure->matches()->first();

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

        $pairings = $this->structuralPairings($structure);
        $roundLabel = BracketSupport::roundLabelFor($expectedMatchCount);
        $this->ensureFinalHasTwoParticipants($roundLabel, $pairings);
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
                if ($pairing['kind'] === self::PAIRING_EMPTY) {
                    $this->createEmptyMatch($bracket, $nextRound, $pairing['bracketMatch']);

                    continue;
                }

                if ($pairing['kind'] === self::PAIRING_BYE) {
                    ($this->createGame)([
                        'competition_id' => $competitionId,
                        'bracket_id' => $bracket->id,
                        'bracket_purpose' => BracketGamePurpose::Main,
                        'entry1_id' => $pairing['entry1Id'],
                        'entry2_id' => null,
                        'winner_entry_id' => $pairing['entry1Id'],
                        'status' => GameStatus::Finished,
                        'finished_at' => now(),
                        'is_bye' => true,
                        'round' => $roundLabel,
                        'bracket_round' => $nextRound,
                        'bracket_match' => $pairing['bracketMatch'],
                    ]);

                    continue;
                }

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

            $this->ensureGeneratedRoundIsComplete($bracket, $nextRound, team: false);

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
                pairings: $pairings,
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

        $structure = $this->currentRoundStructure(
            $bracket,
            $currentRoundTeamTies,
            $currentRound,
            'enfrentamiento',
        );
        $expectedMatchCount = $structure->matchCount();

        if ($expectedMatchCount === 1) {
            $finalTeamTie = $structure->matches()->first();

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

        $pairings = $this->structuralPairings($structure);
        $roundLabel = BracketSupport::roundLabelFor($expectedMatchCount);
        $this->ensureFinalHasTwoParticipants($roundLabel, $pairings);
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
                if ($pairing['kind'] === self::PAIRING_EMPTY) {
                    $this->createEmptyMatch($bracket, $nextRound, $pairing['bracketMatch']);

                    continue;
                }

                // Con entry2Id null, CreateBracketTeamTieAction crea el BYE
                // finalizado y sin partidos internos.
                ($this->createBracketTeamTie)(
                    competition: $competition,
                    bracket: $bracket,
                    entry1Id: $pairing['entry1Id'],
                    entry2Id: $pairing['kind'] === self::PAIRING_BYE ? null : $pairing['entry2Id'],
                    bracketRound: $nextRound,
                    bracketMatch: $pairing['bracketMatch'],
                    bracketPurpose: BracketGamePurpose::Main,
                    roundLabel: $roundLabel,
                );
            }

            $this->ensureGeneratedRoundIsComplete($bracket, $nextRound, team: true);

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
                pairings: $pairings,
                thirdPlaceCreated: $shouldCreateThirdPlace ? $thirdPlaceCreated : null,
                thirdPlaceId: $thirdPlaceTeamTie?->id,
                matchEntity: 'team_tie',
            );

            return $bracket->load(Bracket::overviewRelations($bracket->competition));
        });
    }

    /**
     * Valida la ronda actual contra la estructura de la llave: la cantidad de
     * posiciones sale de `bracket_size`, no de los registros encontrados, y
     * cada posición debe tener un partido (o enfrentamiento) o un cruce vacío
     * registrado. Un número ausente, repetido o fuera de rango se rechaza, y
     * también un cruce vacío registrado en una ronda que todavía no se generó.
     *
     * @param  Collection<int, Game|TeamTie>  $currentRoundMatches
     */
    private function currentRoundStructure(
        Bracket $bracket,
        Collection $currentRoundMatches,
        int $currentRound,
        string $matchNoun,
    ): BracketRoundStructure {
        $emptyMatches = $bracket->emptyMatches()->get();

        if ($emptyMatches->contains(fn (BracketEmptyMatch $emptyMatch): bool => (int) $emptyMatch->bracket_round > $currentRound)) {
            throw ValidationException::withMessages([
                'bracket' => ['El cuadro eliminatorio tiene cruces vacíos registrados en una ronda que todavía no fue generada.'],
            ]);
        }

        return BracketRoundStructure::resolve(
            bracketSize: (int) $bracket->bracket_size,
            round: $currentRound,
            matches: $currentRoundMatches,
            emptyMatches: $emptyMatches
                ->filter(fn (BracketEmptyMatch $emptyMatch): bool => (int) $emptyMatch->bracket_round === $currentRound)
                ->values(),
            matchNoun: $matchNoun,
        );
    }

    /**
     * Cruces de la ronda siguiente según la geometría de la llave: el partido d
     * recibe al ganador de la posición 2d-1 (lado 1) y al de la 2d (lado 2).
     * Un cruce vacío es una posición resuelta sin ganador:
     *
     * - dos ganadores: partido normal, con el orden de lados de la geometría;
     * - un ganador: BYE, con el presente siempre en el lado 1;
     * - ningún ganador: nuevo cruce vacío.
     *
     * Quien llama ya verificó que toda posición real esté finalizada y con
     * ganador.
     *
     * @return list<array{bracketMatch: int, kind: string, entry1Id: int|null, entry2Id: int|null}>
     */
    private function structuralPairings(BracketRoundStructure $structure): array
    {
        $pairings = [];
        $destinationCount = intdiv($structure->matchCount(), 2);

        for ($destinationMatch = 1; $destinationMatch <= $destinationCount; $destinationMatch++) {
            [$source1, $source2] = BracketPositionSupport::sourceMatchNumbers($destinationMatch);
            $winner1 = $this->positionWinner($structure, $source1);
            $winner2 = $this->positionWinner($structure, $source2);

            if ($winner1 !== null && $winner2 !== null) {
                $pairings[] = [
                    'bracketMatch' => $destinationMatch,
                    'kind' => self::PAIRING_MATCH,
                    'entry1Id' => $winner1,
                    'entry2Id' => $winner2,
                ];

                continue;
            }

            if ($winner1 === null && $winner2 === null) {
                $pairings[] = [
                    'bracketMatch' => $destinationMatch,
                    'kind' => self::PAIRING_EMPTY,
                    'entry1Id' => null,
                    'entry2Id' => null,
                ];

                continue;
            }

            $pairings[] = [
                'bracketMatch' => $destinationMatch,
                'kind' => self::PAIRING_BYE,
                'entry1Id' => $winner1 ?? $winner2,
                'entry2Id' => null,
            ];
        }

        return $pairings;
    }

    private function positionWinner(BracketRoundStructure $structure, int $matchNumber): ?int
    {
        if ($structure->isEmptyMatch($matchNumber)) {
            return null;
        }

        return (int) $structure->positions()->get($matchNumber)->winner_entry_id;
    }

    /**
     * Protección transitoria (Etapa 2B.2d): una final con un solo
     * participante o sin ninguno todavía no tiene regla deportiva. La creación
     * de la llave ya rechaza esas configuraciones; esto evita generarla si
     * llegara a presentarse.
     *
     * @param  list<array{bracketMatch: int, kind: string, entry1Id: int|null, entry2Id: int|null}>  $pairings
     */
    private function ensureFinalHasTwoParticipants(string $roundLabel, array $pairings): void
    {
        if ($roundLabel !== 'Final') {
            return;
        }

        foreach ($pairings as $pairing) {
            if ($pairing['kind'] !== self::PAIRING_MATCH) {
                throw ValidationException::withMessages([
                    'bracket' => ['No se puede generar la final: quedaría con un solo participante o sin participantes y la llave todavía no admite una final sin rival.'],
                ]);
            }
        }
    }

    private function createEmptyMatch(Bracket $bracket, int $bracketRound, int $bracketMatch): void
    {
        BracketEmptyMatch::query()->create([
            'bracket_id' => $bracket->id,
            'bracket_round' => $bracketRound,
            'bracket_match' => $bracketMatch,
        ]);
    }

    /**
     * La ronda recién generada debe cubrir todas sus posiciones; si no, la
     * transacción se revierte.
     */
    private function ensureGeneratedRoundIsComplete(Bracket $bracket, int $round, bool $team): void
    {
        $query = $team ? $bracket->teamTies() : $bracket->games();

        BracketRoundStructure::resolve(
            bracketSize: (int) $bracket->bracket_size,
            round: $round,
            matches: $query->mainBracket()->where('bracket_round', $round)->get(),
            emptyMatches: $bracket->emptyMatches()->where('bracket_round', $round)->get(),
            matchNoun: $team ? 'enfrentamiento' : 'partido',
        );
    }

    /**
     * @param  list<array{bracketMatch: int, kind: string, entry1Id: int|null, entry2Id: int|null}>  $pairings
     */
    private function auditRoundAdvanced(
        Bracket $bracket,
        int $currentRound,
        int $nextRound,
        array $pairings,
        ?bool $thirdPlaceCreated,
        ?int $thirdPlaceId,
        ?string $matchEntity = null,
    ): void {
        $kinds = array_count_values(array_column($pairings, 'kind'));
        $matches = $kinds[self::PAIRING_MATCH] ?? 0;
        $byes = $kinds[self::PAIRING_BYE] ?? 0;
        $matchesCreated = $matches + $byes;

        $auditSummary = [
            'source_round' => $currentRound,
            'generated_round' => $nextRound,
            'games_created' => $matchesCreated,
            'players_advanced' => ($matches * 2) + $byes,
            'byes_created' => $byes,
            'empty_matches_created' => $kinds[self::PAIRING_EMPTY] ?? 0,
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
