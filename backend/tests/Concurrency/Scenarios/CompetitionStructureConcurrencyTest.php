<?php

namespace Tests\Concurrency\Scenarios;

use App\Actions\CompetitionEntry\PersistCompetitionEntryAction;
use App\Actions\Group\CreateGroupAction;
use App\Actions\Group\PersistGroupEntryAction;
use App\Enums\AuditAction;
use App\Enums\GameStatus;
use App\Models\Category;
use App\Models\Competition;
use App\Models\CompetitionFinalStanding;
use App\Models\Game;
use App\Models\Group;
use App\Models\GroupEntry;
use App\Models\TeamTie;
use App\Models\TeamTieFormat;
use App\Models\Tournament;
use App\Support\Competition\CompetitionStructureGuard;
use App\Support\Competition\TeamCompetitionStructureGuard;
use App\Support\Tournament\TournamentLifecycleGuard;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group as TestGroup;
use PHPUnit\Framework\Attributes\Test;
use Tests\Concurrency\Support\ActorProcess;
use Tests\Concurrency\Support\ActorResult;
use Tests\Concurrency\Support\Barrier;
use Tests\Concurrency\Support\BarrierHook;
use Tests\Concurrency\Support\Wait;

/**
 * Edición de campos estructurales de una competencia frente al inicio de la
 * actividad deportiva (primer set, W.O.) y a la generación de enfrentamientos.
 *
 * Dos órdenes por caso:
 *  - la actividad confirma entre el Form Request y la transacción de la
 *    edición: la edición se rechaza con el 422 del guard;
 *  - la edición ya tomó sus locks y confirma primero: la actividad espera
 *    y usa la configuración confirmada.
 */
#[TestGroup('scenario')]
final class CompetitionStructureConcurrencyTest extends ScenarioTestCase
{
    /** Marca del actor de edición entre el Form Request y la Action. */
    private const SQL_VALIDATED = '/^select \'update-competition:validated\' as phase$/';

    /** Lock del partido al cargar un set. */
    private const SQL_RECORD_SET_GAME_LOCK = '/^select \* from `games` where `games`.`id` = \? limit 1 for update$/';

    /** Lock de los partidos abiertos de la inscripción retirada (W.O.). */
    private const SQL_WALKOVER_GAMES_LOCK = '/from `games` where `games`.`group_id` = \?.* for update$/';

    /** Lock de la competencia al consolidar la clasificación final. */
    private const SQL_FINAL_STANDINGS_COMPETITION_LOCK = '/^select \* from `competitions` where `competitions`.`id` = \? limit 1 for update$/';

    /** Lock de los partidos de la competencia en la edición estructural. */
    private const SQL_STRUCTURE_GAMES_LOCK = '/^select .* from `games` where `competition_id` = \? order by `id` asc for update$/';

    /** Cambio de estado del partido al cargar un set (FK hacia competitions). */
    private const SQL_GAME_STATUS_UPDATE = '/^update `games` set `status` = \?/';

    /** Primera inserción de la generación de enfrentamientos (FK hacia competitions). */
    private const SQL_INSERT_TEAM_TIE = '/^insert into `team_ties`/';

    private const SQL_INSERT_GAME = '/^insert into `games`/';

    private const SQL_TOURNAMENT_GAMES_LOCK = '/^select `id` from `games` where `competition_id` in \(select `id` from `competitions`/';

    private int $deadlocksBefore = 0;

    protected function setUp(): void
    {
        parent::setUp();

        $this->deadlocksBefore = $this->innodbDeadlocks();
    }

    /**
     * @return array<string, array{string, int|null}>
     */
    public static function structuralChanges(): array
    {
        return [
            'categoría' => ['category_id', null],
            'puntos por set' => ['points_per_set', 21],
            'mejor de en grupos' => ['group_stage_best_of', 3],
        ];
    }

    #[Test]
    #[DataProvider('structuralChanges')]
    public function structural_change_is_rejected_if_the_first_set_commits_first(string $field, ?int $value): void
    {
        $setup = $this->singlesSetup();
        $value ??= (int) $setup['next']->id;
        $before = (int) $setup['competition']->fresh()->{$field};
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('validated', pattern: self::SQL_VALIDATED);
        $this->concurrency()->actor('update', 'update-competition', [
            'competition_id' => (int) $setup['competition']->id,
            'payload' => [$field => $value],
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $set = $this->recordSet((int) $setup['game']->id)->wait();
        $this->assertTrue($set->ok(), $set->describe());

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->outcome("{$field}: primer set antes de la edición", $setup, $mark, $results, ['update' => [ValidationException::class]]);

        $this->assertRejectedWith($results['update'], CompetitionStructureGuard::LOCK_MESSAGE);
        $this->assertSame($before, (int) $setup['competition']->fresh()->{$field});
        $this->assertSame(GameStatus::Finished, $setup['game']->fresh()->status);
        $this->assertSame(0, $this->auditCount(AuditAction::COMPETITION_UPDATED->value, $mark));
    }

    #[Test]
    public function first_set_waits_for_a_committed_category_change(): void
    {
        $setup = $this->singlesSetup();
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('committing', on: BarrierHook::ON_COMMITTING);
        $this->concurrency()->actor('update', 'update-competition', [
            'competition_id' => (int) $setup['competition']->id,
            'payload' => ['category_id' => (int) $setup['next']->id],
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $set = $this->recordSet((int) $setup['game']->id);
        $this->waitUntilBlocked($set, self::SQL_RECORD_SET_GAME_LOCK, 'lock del partido');

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->outcome('categoría: edición confirmada antes del primer set', $setup, $mark, $results);

        $this->assertTrue($results['update']->ok(), $results['update']->describe());
        $this->assertTrue($results['set']->ok(), $results['set']->describe());
        $this->assertWaitedForCommit($results['set'], self::SQL_RECORD_SET_GAME_LOCK, $results['update']);
        $this->assertSame((int) $setup['next']->id, (int) $setup['competition']->fresh()->category_id);
        $this->assertSame(GameStatus::Finished, $setup['game']->fresh()->status);
    }

    #[Test]
    public function first_set_uses_the_committed_points_per_set(): void
    {
        $setup = $this->singlesSetup();
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('committing', on: BarrierHook::ON_COMMITTING);
        $this->concurrency()->actor('update', 'update-competition', [
            'competition_id' => (int) $setup['competition']->id,
            'payload' => ['points_per_set' => 21],
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $set = $this->recordSet((int) $setup['game']->id, 21, 0);
        $this->waitUntilBlocked($set, self::SQL_RECORD_SET_GAME_LOCK, 'lock del partido');

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->outcome('puntos por set: edición confirmada antes del primer set', $setup, $mark, $results);

        $this->assertTrue($results['update']->ok(), $results['update']->describe());
        $this->assertTrue($results['set']->ok(), $results['set']->describe());
        $this->assertSame(21, (int) $setup['competition']->fresh()->points_per_set);

        $game = $setup['game']->fresh('sets');
        $this->assertSame(GameStatus::Finished, $game->status);
        $this->assertSame(21, (int) $game->sets->sole()->player1_score);
    }

    #[Test]
    public function category_change_is_rejected_if_a_walkover_commits_first(): void
    {
        $setup = $this->singlesSetup();
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('validated', pattern: self::SQL_VALIDATED);
        $this->concurrency()->actor('update', 'update-competition', [
            'competition_id' => (int) $setup['competition']->id,
            'payload' => ['category_id' => (int) $setup['next']->id],
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $walkover = $this->withdraw($setup)->wait();
        $this->assertTrue($walkover->ok(), $walkover->describe());

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->outcome('categoría: W.O. antes de la edición', $setup, $mark, $results, ['update' => [ValidationException::class]]);

        $this->assertRejectedWith($results['update'], CompetitionStructureGuard::LOCK_MESSAGE);
        $this->assertSame((int) $setup['current']->id, (int) $setup['competition']->fresh()->category_id);
        $this->assertSame(GameStatus::Finished, $setup['game']->fresh()->status);
    }

    #[Test]
    public function walkover_waits_for_a_committed_category_change(): void
    {
        $setup = $this->singlesSetup();
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('committing', on: BarrierHook::ON_COMMITTING);
        $this->concurrency()->actor('update', 'update-competition', [
            'competition_id' => (int) $setup['competition']->id,
            'payload' => ['category_id' => (int) $setup['next']->id],
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $walkover = $this->withdraw($setup);
        $this->waitUntilBlocked($walkover, self::SQL_WALKOVER_GAMES_LOCK, 'lock de los partidos del W.O.');

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->outcome('categoría: edición confirmada antes del W.O.', $setup, $mark, $results);

        $this->assertTrue($results['update']->ok(), $results['update']->describe());
        $this->assertTrue($results['walkover']->ok(), $results['walkover']->describe());
        $this->assertWaitedForCommit($results['walkover'], self::SQL_WALKOVER_GAMES_LOCK, $results['update']);
        $this->assertSame((int) $setup['next']->id, (int) $setup['competition']->fresh()->category_id);
        $this->assertSame(GameStatus::Finished, $setup['game']->fresh()->status);
    }

    /**
     * @return array<string, array{string}>
     */
    public static function teamStructuralChanges(): array
    {
        return [
            'formato de enfrentamiento' => ['team_tie_format_id'],
            'tamaño del equipo' => ['team_size'],
        ];
    }

    #[Test]
    #[DataProvider('teamStructuralChanges')]
    public function team_field_change_is_rejected_if_team_ties_are_generated_first(string $field): void
    {
        $setup = $this->teamSetup();
        $value = $field === 'team_tie_format_id' ? (int) $setup['nextFormat']->id : 2;
        $before = (int) $setup['competition']->fresh()->{$field};
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('validated', pattern: self::SQL_VALIDATED);
        $this->concurrency()->actor('update', 'update-competition', [
            'competition_id' => (int) $setup['competition']->id,
            'payload' => [$field => $value],
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $generation = $this->generate($setup)->wait();
        $this->assertTrue($generation->ok(), $generation->describe());

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->outcome("{$field}: enfrentamientos generados antes de la edición", $setup, $mark, $results, ['update' => [ValidationException::class]]);

        $this->assertRejectedWith($results['update'], TeamCompetitionStructureGuard::FORMAT_LOCK_MESSAGE);
        $this->assertSame($before, (int) $setup['competition']->fresh()->{$field});
        $this->assertSame(
            [(int) $setup['format']->id],
            TeamTie::query()->where('competition_id', $setup['competition']->id)->distinct()->pluck('team_tie_format_id')->map(fn ($id): int => (int) $id)->all(),
        );
    }

    /**
     * La generación espera la edición en su primera inserción (FK
     * team_ties.competition_id). Al confirmar la edición, MariaDB responde
     * 1020 a esa inserción porque la generación ya había abierto su vista y
     * la Action no reintenta: no quedan enfrentamientos con el formato
     * anterior. El 1020 no depende de esta corrección; lo reproduce
     * Findings/TeamTieGenerationConcurrentEditTest con una edición descriptiva.
     */
    #[Test]
    public function team_tie_generation_never_uses_the_format_replaced_by_a_committed_change(): void
    {
        $setup = $this->teamSetup();
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('committing', on: BarrierHook::ON_COMMITTING);
        $this->concurrency()->actor('update', 'update-competition', [
            'competition_id' => (int) $setup['competition']->id,
            'payload' => ['team_tie_format_id' => (int) $setup['nextFormat']->id],
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $generation = $this->generate($setup);
        $this->waitUntilBlocked($generation, self::SQL_INSERT_TEAM_TIE, 'inserción del enfrentamiento');

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->outcome('formato: edición confirmada antes de generar enfrentamientos', $setup, $mark, $results, ['generation' => [1020]], ['generation']);

        $this->assertTrue($results['update']->ok(), $results['update']->describe());
        $this->assertSame(1020, $results['generation']->driverCode(), $results['generation']->describe());
        $this->assertSame((int) $setup['nextFormat']->id, (int) $setup['competition']->fresh()->team_tie_format_id);
        $this->assertFalse(TeamTie::query()->where('competition_id', $setup['competition']->id)->exists());
    }

    #[Test]
    public function category_change_is_rejected_if_the_only_real_game_finishes_the_competition_first(): void
    {
        $setup = $this->knockoutSetup();
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('validated', pattern: self::SQL_VALIDATED);
        $this->concurrency()->actor('update', 'update-competition', [
            'competition_id' => (int) $setup['competition']->id,
            'payload' => ['category_id' => (int) $setup['next']->id],
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $set = $this->recordSet((int) $setup['game']->id)->wait();
        $this->assertTrue($set->ok(), $set->describe());

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->outcome('categoría: final única antes de la edición', $setup, $mark, $results, ['update' => [ValidationException::class]]);

        $this->assertRejectedWith($results['update'], CompetitionStructureGuard::LOCK_MESSAGE);
        $this->assertSame((int) $setup['current']->id, (int) $setup['competition']->fresh()->category_id);
        $this->assertCompetitionFinished($setup);
    }

    #[Test]
    public function only_real_game_waits_for_a_committed_category_change(): void
    {
        $setup = $this->knockoutSetup();
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('committing', on: BarrierHook::ON_COMMITTING);
        $this->concurrency()->actor('update', 'update-competition', [
            'competition_id' => (int) $setup['competition']->id,
            'payload' => ['category_id' => (int) $setup['next']->id],
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $set = $this->recordSet((int) $setup['game']->id);
        $this->waitUntilBlocked($set, self::SQL_RECORD_SET_GAME_LOCK, 'lock de la final');

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->outcome('categoría: edición confirmada antes de la final única', $setup, $mark, $results);

        $this->assertTrue($results['update']->ok(), $results['update']->describe());
        $this->assertTrue($results['set']->ok(), $results['set']->describe());
        $this->assertWaitedForCommit($results['set'], self::SQL_RECORD_SET_GAME_LOCK, $results['update']);
        $this->assertSame((int) $setup['next']->id, (int) $setup['competition']->fresh()->category_id);
        $this->assertCompetitionFinished($setup);
    }

    /**
     * La carga del set retiene el partido y todavía no tomó la competencia
     * para consolidar la clasificación final. La edición espera el partido
     * sin retener la competencia: no hay ciclo Game ↔ Competition. Al
     * confirmar el set, el lock de la edición responde 1020 (su vista es
     * anterior) y el reintento rechaza con el 422 del guard.
     */
    #[Test]
    public function category_change_waits_for_the_final_that_is_consolidating_the_competition(): void
    {
        $setup = $this->knockoutSetup();
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('before-standings', pattern: self::SQL_FINAL_STANDINGS_COMPETITION_LOCK);
        $set = $this->recordSet((int) $setup['game']->id, barriers: [$barrier]);
        $barrier->waitUntilArrived();

        $update = $this->concurrency()->actor('update', 'update-competition', [
            'competition_id' => (int) $setup['competition']->id,
            'payload' => ['category_id' => (int) $setup['next']->id],
        ]);
        $this->waitUntilBlocked($update, self::SQL_STRUCTURE_GAMES_LOCK, 'lock de los partidos de la competencia');

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->outcome('categoría: edición durante la consolidación de la final única', $setup, $mark, $results, ['update' => [ValidationException::class]], ['update']);

        $this->assertTrue($results['set']->ok(), $results['set']->describe());
        $this->assertRejectedWith($results['update'], CompetitionStructureGuard::LOCK_MESSAGE);
        $this->assertWaitedForCommit($results['update'], self::SQL_STRUCTURE_GAMES_LOCK, $results['set']);
        $this->assertSame((int) $setup['current']->id, (int) $setup['competition']->fresh()->category_id);
        $this->assertCompetitionFinished($setup);
    }

    /**
     * La edición retiene solo el rango de partidos de la competencia (antes
     * del lock de la competencia). La generación de un round robin espera
     * al insertar partidos de esa competencia, sin tomar todavía el lock
     * compartido de la FK: la edición obtiene la competencia sin deadlock.
     * Tras el commit la inserción responde 1020 y la generación, sin
     * reintento, no crea partidos; sin esta corrección ocurría lo mismo,
     * esperando en la FK (ver Findings/TeamTieGenerationConcurrentEditTest).
     */
    #[Test]
    public function game_insertion_waits_for_the_games_range_lock(): void
    {
        $setup = $this->singlesSetup();
        $group = $this->unscheduledSinglesGroup($setup['competition']);
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('before-competition-lock', pattern: self::SQL_FINAL_STANDINGS_COMPETITION_LOCK);
        $this->concurrency()->actor('update', 'update-competition', [
            'competition_id' => (int) $setup['competition']->id,
            'payload' => ['category_id' => (int) $setup['next']->id],
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $generation = $this->generate(['group' => $group]);
        $this->waitUntilBlocked($generation, self::SQL_INSERT_GAME, 'inserción de partidos');

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->outcome('categoría: generación de partidos con el rango bloqueado', $setup, $mark, $results, ['generation' => [1020]], ['generation']);

        $this->assertTrue($results['update']->ok(), $results['update']->describe());
        $this->assertSame(1020, $results['generation']->driverCode(), $results['generation']->describe());
        $this->assertWaitedForCommit($results['generation'], self::SQL_INSERT_GAME, $results['update']);
        $this->assertFalse(Game::query()->where('group_id', $group->id)->exists());
    }

    /**
     * La edición espera el partido; al confirmarse el set su lock responde
     * 1020 (la vista la abrió el subquery de competencias) y el reintento
     * rechaza con el 422 del guard de fecha de inicio.
     */
    #[Test]
    public function start_date_change_waits_for_the_first_set_and_is_rejected(): void
    {
        $setup = $this->singlesSetup();
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('set-committing', on: BarrierHook::ON_COMMITTING);
        $this->recordSet($setup['game']->id, barriers: [$barrier]);
        $barrier->waitUntilArrived();

        $update = $this->concurrency()->actor('tournament', 'update-tournament', [
            'tournament_id' => (int) $setup['tournament']->id,
            'payload' => ['start_date' => $setup['tournament']->start_date->copy()->addDay()->toDateString()],
        ]);
        $this->waitUntilBlocked($update, self::SQL_TOURNAMENT_GAMES_LOCK, 'lock de partidos del torneo');

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->outcome('fecha de inicio: primer set confirmado durante la edición', $setup, $mark, $results, ['tournament' => [ValidationException::class]], ['tournament']);

        $this->assertTrue($results['set']->ok(), $results['set']->describe());
        $this->assertRejectedWith($results['tournament'], TournamentLifecycleGuard::START_DATE_ACTIVITY_MESSAGE);
        $this->assertWaitedForCommit($results['tournament'], self::SQL_TOURNAMENT_GAMES_LOCK, $results['set']);
        $this->assertSame($setup['tournament']->start_date->toDateString(), $setup['tournament']->fresh()->start_date->toDateString());
    }

    #[Test]
    public function first_set_waits_for_a_committed_start_date_change(): void
    {
        $setup = $this->singlesSetup();
        $mark = $this->auditMark();
        $nextStart = $setup['tournament']->start_date->copy()->addDay()->toDateString();

        $barrier = $this->concurrency()->barrier('tournament-committing', on: BarrierHook::ON_COMMITTING);
        $this->concurrency()->actor('tournament', 'update-tournament', [
            'tournament_id' => (int) $setup['tournament']->id,
            'payload' => ['start_date' => $nextStart],
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $set = $this->recordSet($setup['game']->id);
        $this->waitUntilBlocked($set, self::SQL_RECORD_SET_GAME_LOCK, 'lock del partido');

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->outcome('fecha de inicio: edición confirmada antes del primer set', $setup, $mark, $results);

        $this->assertTrue($results['tournament']->ok(), $results['tournament']->describe());
        $this->assertTrue($results['set']->ok(), $results['set']->describe());
        $this->assertWaitedForCommit($results['set'], self::SQL_RECORD_SET_GAME_LOCK, $results['tournament']);
        $this->assertSame($nextStart, $setup['tournament']->fresh()->start_date->toDateString());
    }

    /**
     * Una edición descriptiva (con los campos estructurales sin cambios, como
     * los envía el formulario) no bloquea partidos. El set toma el partido y
     * solo espera al cambiar su estado: la FK games.competition_id pide un
     * lock compartido de la competencia, que la edición retiene hasta el commit.
     * Esa espera termina en 1020 y la carga del set se recupera con su
     * reintento; ocurre igual con cualquier edición de la competencia.
     */
    #[Test]
    public function descriptive_change_does_not_lock_games(): void
    {
        $setup = $this->singlesSetup();
        $mark = $this->auditMark();

        $barrier = $this->concurrency()->barrier('committing', on: BarrierHook::ON_COMMITTING);
        $this->concurrency()->actor('update', 'update-competition', [
            'competition_id' => (int) $setup['competition']->id,
            'payload' => [
                'name' => 'Singles renombrada',
                'category_id' => (int) $setup['current']->id,
                'points_per_set' => 11,
                'format' => 'groups_knockout',
            ],
        ], [$barrier]);
        $barrier->waitUntilArrived();

        $set = $this->recordSet((int) $setup['game']->id);
        $this->waitUntilBlocked($set, self::SQL_GAME_STATUS_UPDATE, 'cambio de estado del partido');

        $barrier->release();
        $results = $this->concurrency()->waitAll();
        $this->outcome('nombre: edición descriptiva durante el primer set', $setup, $mark, $results, [], ['set']);

        $this->assertTrue($results['update']->ok(), $results['update']->describe());
        $this->assertTrue($results['set']->ok(), $results['set']->describe());
        $this->assertWaitedForCommit($results['set'], self::SQL_GAME_STATUS_UPDATE, $results['update']);
        $this->assertSame([], array_filter(
            $results['update']->traceEntries(),
            static fn (array $entry): bool => $entry['kind'] === 'sql' && str_contains((string) $entry['sql'], 'from `games`') && str_contains((string) $entry['sql'], 'for update'),
        ));
        $fresh = $setup['competition']->fresh();
        $this->assertSame('Singles renombrada', $fresh->name);
        $this->assertSame((int) $setup['current']->id, (int) $fresh->category_id);
        $this->assertSame(GameStatus::Finished, $setup['game']->fresh()->status);
    }

    /**
     * @return array{tournament: Tournament, competition: Competition, game: Game, group: Group, current: Category, next: Category}
     */
    private function singlesSetup(): array
    {
        [$current, $next] = $this->categories();
        $fixtures = $this->fixtures();
        $tournament = $fixtures->tournament();
        $competition = $fixtures->singlesCompetition($tournament);
        $competition->forceFill(['category_id' => $current->id])->save();
        $group = $fixtures->singlesGroup($competition, $fixtures->players(3), 'Grupo');

        return [
            'tournament' => $tournament,
            'competition' => $competition,
            'group' => $group,
            'game' => Game::query()->where('group_id', $group->id)->orderBy('id')->firstOrFail(),
            'current' => $current,
            'next' => $next,
        ];
    }

    /**
     * Grupo con dos inscripciones nuevas, sin round robin generado.
     */
    private function unscheduledSinglesGroup(Competition $competition): Group
    {
        $group = app(CreateGroupAction::class)(['competition_id' => $competition->id, 'name' => 'Grupo sin partidos']);

        foreach ($this->fixtures()->players(2) as $player) {
            app(PersistGroupEntryAction::class)($group, app(PersistCompetitionEntryAction::class)([
                'competition_id' => $competition->id,
                'player_id' => $player->id,
            ]));
        }

        return $group->fresh();
    }

    /**
     * @return array{tournament: Tournament, competition: Competition, game: Game, current: Category, next: Category}
     */
    private function knockoutSetup(): array
    {
        [$current, $next] = $this->categories();
        $tournament = $this->fixtures()->tournament();
        $knockout = $this->fixtures()->singlesKnockoutFinal($tournament);
        $knockout['competition']->forceFill(['category_id' => $current->id])->save();

        return [
            'tournament' => $tournament,
            'competition' => $knockout['competition'],
            'game' => $knockout['game'],
            'current' => $current,
            'next' => $next,
        ];
    }

    /**
     * @return array{tournament: Tournament, competition: Competition, group: Group, format: TeamTieFormat, nextFormat: TeamTieFormat}
     */
    private function teamSetup(): array
    {
        $tournament = $this->fixtures()->tournament();
        $team = $this->fixtures()->unscheduledTeamGroup($tournament);

        return [
            'tournament' => $tournament,
            'competition' => $team['competition'],
            'group' => $team['group'],
            'format' => $team['format'],
            'nextFormat' => $this->fixtures()->teamTieFormat('Copa alternativa '.$this->concurrency()->id),
        ];
    }

    /**
     * @return array{Category, Category}
     */
    private function categories(): array
    {
        return [
            Category::query()->create(['name' => 'Primera', 'slug' => 'primera', 'active' => true]),
            Category::query()->create(['name' => 'Segunda', 'slug' => 'segunda', 'active' => true]),
        ];
    }

    /**
     * @param  list<Barrier>  $barriers
     */
    private function recordSet(int $gameId, int $player1Score = 11, int $player2Score = 0, array $barriers = []): ActorProcess
    {
        return $this->concurrency()->actor('set', 'record-set', [
            'game_id' => $gameId,
            'set_number' => 1,
            'player1_score' => $player1Score,
            'player2_score' => $player2Score,
        ], $barriers);
    }

    /**
     * @param  array{group: Group, game: Game}  $setup
     */
    private function withdraw(array $setup): ActorProcess
    {
        $entryId = (int) $setup['game']->entry1_id;
        $this->assertTrue(GroupEntry::query()->where('group_id', $setup['group']->id)->where('competition_entry_id', $entryId)->exists());

        return $this->concurrency()->actor('walkover', 'withdraw-entry', [
            'group_id' => (int) $setup['group']->id,
            'competition_entry_id' => $entryId,
        ]);
    }

    /**
     * @param  array{group: Group}  $setup
     */
    private function generate(array $setup): ActorProcess
    {
        return $this->concurrency()->actor('generation', 'generate-schedule', [
            'group_id' => (int) $setup['group']->id,
        ]);
    }

    /**
     * Espera a que el actor quede ejecutando la sentencia indicada sin poder
     * completarla (el otro actor retiene el lock). Con PROCESS lo confirma
     * además en INNODB_TRX.
     */
    private function waitUntilBlocked(ActorProcess $actor, string $sqlPattern, string $what): void
    {
        $connectionId = $this->concurrency()->actorConnectionId($actor);
        $diagnostics = $this->concurrency()->diagnostics();

        Wait::until(
            static function () use ($diagnostics, $connectionId, $sqlPattern): ?bool {
                $info = (string) ($diagnostics->process($connectionId)['Info'] ?? '');

                return preg_match($sqlPattern, $info) === 1 ? true : null;
            },
            10.0,
            "{$actor->name} detenido en {$what}",
            static fn (): string => $diagnostics->snapshot(),
        );

        $this->confirmWaitingIfObservable($actor, $what);
    }

    /**
     * La sentencia del actor que esperó empezó antes del commit del otro y
     * terminó después. Si falló (1020 al obtener el lock), su fin es el
     * siguiente evento de la traza.
     */
    private function assertWaitedForCommit(ActorResult $waiter, string $sqlPattern, ActorResult $holder): void
    {
        $entries = $waiter->traceEntries();
        $index = collect($entries)->search(
            static fn (array $entry): bool => $entry['kind'] === 'sql' && preg_match($sqlPattern, (string) $entry['sql']) === 1,
        );
        $commit = collect($holder->traceEntries())->first(static fn (array $entry): bool => $entry['kind'] === 'COMMITTING');

        $this->assertNotFalse($index, "{$waiter->actor} no ejecutó la sentencia esperada.");
        $this->assertNotNull($commit, "{$holder->actor} no confirmó.");

        $statement = $entries[$index];
        $end = isset($statement['ms'])
            ? $statement['t'] + ((float) $statement['ms'] / 1000)
            : (float) ($entries[$index + 1]['t'] ?? 0);

        $this->assertLessThan($commit['t'], $statement['t'], "{$waiter->actor} empezó después del commit de {$holder->actor}.");
        $this->assertGreaterThan($commit['t'], $end, "{$waiter->actor} no esperó el commit de {$holder->actor}.");
    }

    private function assertRejectedWith(ActorResult $result, string $message): void
    {
        $this->assertFalse($result->ok(), 'La edición debía rechazarse: '.$result->describe());
        $this->assertSame(ValidationException::class, $result->errorClass(), $result->describe());
        $this->assertSame($message, $result->error['message'] ?? null);
    }

    /**
     * @param  array{competition: Competition, game: Game}  $setup
     */
    private function assertCompetitionFinished(array $setup): void
    {
        $this->assertSame(GameStatus::Finished, $setup['game']->fresh()->status);
        $this->assertSame(2, CompetitionFinalStanding::query()->where('competition_id', $setup['competition']->id)->count());
    }

    /**
     * Registra el escenario y exige que no haya deadlocks en el servidor
     * (Innodb_deadlocks sin cambios) ni sentencias fallidas, salvo los
     * actores de $retried, que pueden recuperarse de un 1020 reintentando.
     *
     * @param  array{tournament: Tournament}  $setup
     * @param  array<string, ActorResult>  $results
     * @param  array<string, list<int|string>>  $expectedErrors
     * @param  list<string>  $retried
     */
    private function outcome(string $scenario, array $setup, int $mark, array $results, array $expectedErrors = [], array $retried = []): void
    {
        $this->captureOutcome($scenario, (int) $setup['tournament']->id, $mark, $results, $expectedErrors);
        $this->assertSame($this->deadlocksBefore, $this->innodbDeadlocks(), 'MariaDB detectó un deadlock durante el escenario.');

        foreach ($results as $name => $result) {
            if (in_array($name, $retried, true)) {
                continue;
            }

            $this->assertSame([], $result->failedStatements(), "{$name}: sentencias fallidas.".PHP_EOL.$result->describe());
            $this->assertSame(0, $result->ok() ? $result->count('ROLLBACK') : 0, "{$name}: reintento por error de concurrencia.");
        }
    }

    private function innodbDeadlocks(): int
    {
        return (int) $this->connection()->selectOne("SHOW GLOBAL STATUS LIKE 'Innodb_deadlocks'")->Value;
    }

    private function auditCount(string $action, int $fromId): int
    {
        return (int) $this->connection()->table('activity_log')->where('id', '>', $fromId)->where('description', $action)->count();
    }
}
