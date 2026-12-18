<?php

namespace Tests\Concurrency\Support\Fixtures;

use App\Actions\Bracket\CreateBracketKnockoutAction;
use App\Actions\CheckIn\BulkUpdateCompetitionCheckInAction;
use App\Actions\CheckIn\CheckInCompetitionEntryMemberAction;
use App\Actions\Competition\CreateCompetitionAction;
use App\Actions\CompetitionEntry\PersistCompetitionEntryAction;
use App\Actions\Game\RecordGameSetAction;
use App\Actions\Group\CreateGroupAction;
use App\Actions\Group\GenerateGroupRoundRobinScheduleAction;
use App\Actions\Group\PersistGroupEntryAction;
use App\Actions\PlayingTable\CreatePlayingTableAction;
use App\Actions\PlayingTable\PauseTableAllocationAction;
use App\Actions\Tournament\CreateTournamentAction;
use App\Enums\CompetitionCheckInBulkAction;
use App\Enums\CompetitionFormat;
use App\Enums\CompetitionType;
use App\Enums\GameStatus;
use App\Enums\TeamTieModality;
use App\Models\Competition;
use App\Models\CompetitionEntry;
use App\Models\CompetitionEntryMember;
use App\Models\Game;
use App\Models\Group;
use App\Models\Player;
use App\Models\PlayingTable;
use App\Models\TeamTie;
use App\Models\TeamTieFormat;
use App\Models\TeamTieFormatSlot;
use App\Models\TeamTieGame;
use App\Models\Tournament;
use Illuminate\Foundation\Application;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;

/**
 * Datos de partida para la suite de concurrencia, construidos con las
 * Actions reales (validaciones, auditoría y reconciliaciones posteriores al
 * commit incluidas), sin reimplementar reglas de negocio. Los datos se
 * confirman: los actores los ven desde sus procesos.
 *
 * Partidos de grupo a un set (best of 1): un set cargado finaliza el partido.
 */
final class ConcurrencyFixtures
{
    private int $playerSequence = 0;

    public function __construct(
        private readonly Application $app,
        private readonly string $runId,
    ) {}

    public function tournament(string $name = 'Torneo concurrencia'): Tournament
    {
        return $this->app->make(CreateTournamentAction::class)([
            'name' => "{$name} {$this->runId}",
            'location' => 'Club concurrencia',
            'start_date' => Carbon::today()->toDateString(),
        ]);
    }

    public function singlesCompetition(Tournament $tournament, string $name = 'Singles'): Competition
    {
        return $this->competition($tournament, $name, CompetitionType::Singles);
    }

    public function doublesCompetition(Tournament $tournament, string $name = 'Dobles'): Competition
    {
        return $this->competition($tournament, $name, CompetitionType::Doubles);
    }

    /**
     * Dos equipos de un jugador y un enfrentamiento pendiente. El formato pide
     * dos victorias en dos singles: un set deja el enfrentamiento en curso.
     *
     * @return array{competition: Competition, group: Group, teamTie: TeamTie, rubber: TeamTieGame, entry1PlayerId: int, entry2PlayerId: int}
     */
    public function pendingTeamTie(Tournament $tournament): array
    {
        $team = $this->unscheduledTeamGroup($tournament);
        $this->app->make(GenerateGroupRoundRobinScheduleAction::class)($team['group']->fresh());

        $group = $team['group']->fresh();
        $teamTie = TeamTie::query()->where('group_id', $group->id)->firstOrFail();
        $rubber = TeamTieGame::query()
            ->where('team_tie_id', $teamTie->id)
            ->orderBy('slot_order')
            ->firstOrFail();

        return [
            'competition' => $team['competition'],
            'group' => $group,
            'teamTie' => $teamTie,
            'rubber' => $rubber,
            'entry1PlayerId' => $team['entry1PlayerId'],
            'entry2PlayerId' => $team['entry2PlayerId'],
        ];
    }

    /**
     * Competencia por equipos con dos equipos de un jugador asignados a un
     * grupo, sin enfrentamientos generados.
     *
     * @return array{competition: Competition, group: Group, format: TeamTieFormat, entry1PlayerId: int, entry2PlayerId: int}
     */
    public function unscheduledTeamGroup(Tournament $tournament): array
    {
        $format = $this->teamTieFormat("Copa {$this->runId}");

        $competition = $this->app->make(CreateCompetitionAction::class)([
            'tournament_id' => $tournament->id,
            'name' => 'Equipos',
            'type' => CompetitionType::Team,
            'format' => CompetitionFormat::GroupsKnockout,
            'category' => 'primera',
            'team_size' => 1,
            'team_tie_format_id' => $format->id,
            'points_per_set' => 11,
            'group_stage_best_of' => 1,
            'knockout_stage_best_of' => 1,
            'semifinal_best_of' => 1,
            'final_best_of' => 1,
        ]);

        $players = $this->players(2);
        $entries = [];

        foreach ($players as $index => $player) {
            $entries[] = $this->app->make(PersistCompetitionEntryAction::class)([
                'competition_id' => $competition->id,
                'name' => 'Equipo '.($index + 1),
                'player_ids' => [(int) $player->id],
            ]);
        }

        $group = $this->app->make(CreateGroupAction::class)([
            'competition_id' => $competition->id,
            'name' => 'Grupo',
        ]);

        foreach ($entries as $entry) {
            $this->app->make(PersistGroupEntryAction::class)($group, $entry);
        }

        return [
            'competition' => $competition,
            'group' => $group->fresh(),
            'format' => $format,
            'entry1PlayerId' => $this->playerIdOf($entries[0]),
            'entry2PlayerId' => $this->playerIdOf($entries[1]),
        ];
    }

    /**
     * Formato de dos singles que pide dos victorias.
     */
    public function teamTieFormat(string $name): TeamTieFormat
    {
        $format = TeamTieFormat::query()->create([
            'name' => $name,
            'description' => 'Formato de concurrencia',
            'victories_required' => 2,
            'active' => true,
        ]);

        foreach ([1, 2] as $slot) {
            TeamTieFormatSlot::query()->create([
                'team_tie_format_id' => $format->id,
                'slot_order' => $slot,
                'modality' => TeamTieModality::Singles,
            ]);
        }

        return $format;
    }

    /**
     * Singles de eliminación directa con dos inscripciones: la llave tiene
     * un único partido real (la final). Cargar su set finaliza la competencia.
     *
     * @return array{competition: Competition, game: Game}
     */
    public function singlesKnockoutFinal(Tournament $tournament): array
    {
        $competition = $this->app->make(CreateCompetitionAction::class)([
            'tournament_id' => $tournament->id,
            'name' => 'Singles eliminación directa',
            'type' => CompetitionType::Singles,
            'format' => CompetitionFormat::KnockoutDirect,
            'category' => 'primera',
            'points_per_set' => 11,
            'group_stage_best_of' => 1,
            'knockout_stage_best_of' => 1,
            'semifinal_best_of' => 1,
            'final_best_of' => 1,
        ]);

        foreach ($this->players(2) as $player) {
            $this->app->make(PersistCompetitionEntryAction::class)([
                'competition_id' => $competition->id,
                'player_id' => $player->id,
            ]);
        }

        $this->app->make(CreateBracketKnockoutAction::class)($competition->fresh(), ['name' => 'Llave']);

        return [
            'competition' => $competition->fresh(),
            'game' => Game::query()
                ->where('competition_id', $competition->id)
                ->where('is_bye', false)
                ->sole(),
        ];
    }

    /**
     * @return list<Player>
     */
    public function players(int $count): array
    {
        $players = [];

        for ($index = 1; $index <= $count; $index++) {
            $this->playerSequence++;
            $players[] = Player::query()->create([
                'first_name' => "Jugador{$this->playerSequence}",
                'last_name' => "Concurrencia {$this->runId}",
            ]);
        }

        return $players;
    }

    /**
     * Inscribe a los jugadores, crea el grupo, los asigna y genera el round robin.
     *
     * @param  list<Player>  $players
     */
    public function singlesGroup(Competition $competition, array $players, string $name): Group
    {
        $entries = array_map(
            fn (Player $player) => $this->app->make(PersistCompetitionEntryAction::class)([
                'competition_id' => $competition->id,
                'player_id' => $player->id,
            ]),
            $players,
        );

        return $this->groupWithEntries($competition, $entries, $name);
    }

    /**
     * @param  list<array{Player, Player}>  $pairs
     */
    public function doublesGroup(Competition $competition, array $pairs, string $name): Group
    {
        $entries = array_map(
            fn (array $pair) => $this->app->make(PersistCompetitionEntryAction::class)([
                'competition_id' => $competition->id,
                'player_ids' => [$pair[0]->id, $pair[1]->id],
            ]),
            $pairs,
        );

        return $this->groupWithEntries($competition, $entries, $name);
    }

    /**
     * Crea mesas activas numeradas desde $firstNumber.
     *
     * @return list<PlayingTable>
     */
    public function tables(Tournament $tournament, int $count, int $firstNumber = 1): array
    {
        $tables = [];

        for ($number = $firstNumber; $number < $firstNumber + $count; $number++) {
            $tables[] = $this->app->make(CreatePlayingTableAction::class)($tournament, ['number' => $number]);
        }

        return $tables;
    }

    /**
     * Mesas activas insertadas SIN la Action, es decir, sin la reconciliación
     * posterior al commit: representa mesas cuya reconciliación todavía no
     * corrió (o falló y se registró en el log). Útil para preparar mesas
     * libres con grupos en cola y dejar la asignación a los actores.
     *
     * @return list<PlayingTable>
     */
    public function unreconciledTables(Tournament $tournament, int $count, int $firstNumber = 1): array
    {
        $tables = [];

        for ($number = $firstNumber; $number < $firstNumber + $count; $number++) {
            $tables[] = PlayingTable::factory()->create([
                'tournament_id' => $tournament->id,
                'number' => $number,
                'sort_order' => $number,
                'active' => true,
            ]);
        }

        return $tables;
    }

    public function member(Competition $competition, Player $player): CompetitionEntryMember
    {
        return CompetitionEntryMember::query()
            ->where('competition_id', $competition->id)
            ->where('player_id', $player->id)
            ->firstOrFail();
    }

    /**
     * Acredita uno por uno (Action real, cada acreditación reconcilia) a
     * todos los integrantes de la competencia salvo los indicados.
     *
     * @param  list<Player>  $except
     */
    public function checkInAllExcept(Competition $competition, array $except): void
    {
        $excluded = array_map(static fn (Player $player): int => (int) $player->id, $except);

        $members = CompetitionEntryMember::query()
            ->where('competition_id', $competition->id)
            ->whereNotIn('player_id', $excluded)
            ->orderBy('id')
            ->get();

        foreach ($members as $member) {
            $this->app->make(CheckInCompetitionEntryMemberAction::class)($competition->fresh(), $member);
        }
    }

    public function checkInAll(Competition $competition): void
    {
        $this->app->make(BulkUpdateCompetitionCheckInAction::class)($competition->fresh(), CompetitionCheckInBulkAction::MarkAllPresent);
    }

    public function checkIn(Competition $competition, Player $player): void
    {
        $this->app->make(CheckInCompetitionEntryMemberAction::class)($competition->fresh(), $this->member($competition, $player));
    }

    public function pause(Tournament $tournament): void
    {
        $this->app->make(PauseTableAllocationAction::class)($tournament->fresh());
    }

    /**
     * Finaliza el partido con un set 11-0 a favor del primer participante.
     */
    public function finishGame(Game $game): Game
    {
        return $this->app->make(RecordGameSetAction::class)($game, [
            'set_number' => 1,
            'player1_score' => 11,
            'player2_score' => 0,
        ]);
    }

    /**
     * Finaliza todos los partidos abiertos del grupo.
     */
    public function finishGroup(Group $group): void
    {
        foreach ($this->openGames($group) as $game) {
            $this->finishGame($game);
        }
    }

    /**
     * @return Collection<int, Game>
     */
    public function openGames(Group $group): Collection
    {
        return Game::query()
            ->where('group_id', $group->id)
            ->whereIn('status', [GameStatus::Pending, GameStatus::InProgress])
            ->where('is_bye', false)
            ->orderBy('id')
            ->get();
    }

    private function playerIdOf(CompetitionEntry $entry): int
    {
        return (int) CompetitionEntryMember::query()
            ->where('competition_entry_id', $entry->id)
            ->value('player_id');
    }

    private function competition(Tournament $tournament, string $name, CompetitionType $type): Competition
    {
        return $this->app->make(CreateCompetitionAction::class)([
            'tournament_id' => $tournament->id,
            'name' => $name,
            'type' => $type,
            'format' => CompetitionFormat::GroupsKnockout,
            'category' => 'primera',
            'points_per_set' => 11,
            'group_stage_best_of' => 1,
            'knockout_stage_best_of' => 1,
            'semifinal_best_of' => 1,
            'final_best_of' => 1,
        ]);
    }

    /**
     * @param  list<CompetitionEntry>  $entries
     */
    private function groupWithEntries(Competition $competition, array $entries, string $name): Group
    {
        $group = $this->app->make(CreateGroupAction::class)([
            'competition_id' => $competition->id,
            'name' => $name,
        ]);

        foreach ($entries as $entry) {
            $this->app->make(PersistGroupEntryAction::class)($group, $entry);
        }

        $this->app->make(GenerateGroupRoundRobinScheduleAction::class)($group->fresh());

        return $group->fresh();
    }
}
