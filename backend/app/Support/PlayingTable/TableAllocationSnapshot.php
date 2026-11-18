<?php

namespace App\Support\PlayingTable;

use App\Models\Competition;
use App\Models\Group;
use App\Models\Player;
use App\Models\PlayingTable;
use App\Models\Tournament;
use App\Support\Group\GroupTableEligibility;
use App\Support\Group\GroupTableEligibilityResult;
use Illuminate\Support\Collection;

/**
 * Lectura del estado de asignación de mesas de un torneo (TABLES-3): estado
 * derivado de cada grupo, cola con grupos bloqueados y advertencias de
 * conflicto. No bloquea ni escribe. BuildTableAllocationPayload y
 * BuildGroupPlayingTablePayload dan forma JSON a estos datos.
 */
final class TableAllocationSnapshot
{
    public const STATE_PLAYING = 'playing';

    public const STATE_WAITING = 'waiting';

    public const STATE_BLOCKED = 'blocked';

    public const STATE_NOT_READY = 'not_ready';

    public const STATE_FINISHED = 'finished';

    /**
     * @param  Collection<int, Group>  $groups  Grupos de singles y dobles, por id.
     * @param  array<int, GroupTableEligibilityResult>  $evaluations
     * @param  list<int>  $queue  Ids de la cola, en orden de prioridad.
     * @param  array<int, string>  $playerNames
     */
    private function __construct(
        private readonly Collection $groups,
        private readonly array $evaluations,
        private readonly PlayerAvailability $availability,
        private readonly array $queue,
        private readonly array $playerNames,
    ) {}

    public static function forTournament(Tournament $tournament): self
    {
        $groups = Group::query()
            ->whereIn('competition_id', Competition::query()->select('id')->where('tournament_id', $tournament->id))
            ->with(['competition', 'playingTable'])
            ->orderBy('id')
            ->get()
            ->filter(static fn (Group $group): bool => GroupTableEligibility::isSupported($group))
            ->keyBy('id');

        $evaluations = [];

        foreach ($groups as $group) {
            $group->competition->setRelation('tournament', $tournament);
            $evaluations[(int) $group->id] = GroupTableEligibility::evaluate($group);
        }

        $availability = PlayerAvailability::fromPlayingGroups($groups, $evaluations);

        $queue = $groups
            ->filter(static fn (Group $group): bool => $group->playing_table_id === null
                && $group->table_queued_at !== null
                && ($evaluations[(int) $group->id]->eligible ?? false))
            ->sortBy([
                static fn (Group $a, Group $b): int => $a->table_queued_at <=> $b->table_queued_at,
                static fn (Group $a, Group $b): int => $a->id <=> $b->id,
            ])
            ->keys()
            ->map(static fn (mixed $id): int => (int) $id)
            ->values()
            ->all();

        $playerIds = array_unique(array_merge(...array_values(array_map(
            static fn (GroupTableEligibilityResult $evaluation): array => $evaluation->openGamePlayerIds,
            $evaluations,
        )) ?: [[]]));

        $playerNames = Player::query()
            ->whereIn('id', $playerIds)
            ->get(['id', 'first_name', 'last_name'])
            ->mapWithKeys(static fn (Player $player): array => [
                (int) $player->id => trim(sprintf('%s %s', $player->first_name, $player->last_name)),
            ])
            ->all();

        return new self($groups, $evaluations, $availability, $queue, $playerNames);
    }

    public function evaluation(int $groupId): ?GroupTableEligibilityResult
    {
        return $this->evaluations[$groupId] ?? null;
    }

    /**
     * playing, waiting, blocked, not_ready o finished; null si el grupo no es
     * de singles o dobles de este torneo.
     */
    public function state(int $groupId): ?string
    {
        $group = $this->groups->get($groupId);
        $evaluation = $this->evaluations[$groupId] ?? null;

        if ($group === null || $evaluation === null) {
            return null;
        }

        if ($evaluation->finished) {
            return self::STATE_FINISHED;
        }

        if ($group->playing_table_id !== null) {
            return self::STATE_PLAYING;
        }

        $position = $this->queuePosition($groupId);

        if ($position === null) {
            return self::STATE_NOT_READY;
        }

        return $this->busyPlayers($groupId) === [] ? self::STATE_WAITING : self::STATE_BLOCKED;
    }

    /**
     * Posición en la cola (1..n), incluidos los grupos bloqueados.
     */
    public function queuePosition(int $groupId): ?int
    {
        $index = array_search($groupId, $this->queue, true);

        return $index === false ? null : $index + 1;
    }

    /**
     * Cola completa por prioridad.
     *
     * @return list<array{position: int, group_id: int, state: string, busy_players: list<array<string, mixed>>}>
     */
    public function queue(): array
    {
        $items = [];

        foreach ($this->queue as $index => $groupId) {
            $items[] = [
                'position' => $index + 1,
                'group_id' => $groupId,
                'state' => (string) $this->state($groupId),
                'busy_players' => $this->busyPlayers($groupId),
            ];
        }

        return $items;
    }

    /**
     * Jugadores del grupo ocupados en otro grupo con mesa. Solo aplica a los
     * grupos sin mesa: un grupo que juega no se bloquea (ver warnings()).
     *
     * @return list<array{player_id: int, display_name: string, busy_in: array<string, mixed>}>
     */
    public function busyPlayers(int $groupId): array
    {
        $group = $this->groups->get($groupId);
        $evaluation = $this->evaluations[$groupId] ?? null;

        if ($group === null || $evaluation === null || $group->playing_table_id !== null || $evaluation->finished) {
            return [];
        }

        $busy = [];

        foreach ($this->availability->busyPlayerIds($evaluation->openGamePlayerIds, $groupId) as $playerId) {
            $busyGroupId = $this->availability->busyGroupIds($playerId, $groupId)[0];

            $busy[] = [
                'player_id' => $playerId,
                'display_name' => $this->playerNames[$playerId] ?? '',
                'busy_in' => $this->busyIn($this->groups->get($busyGroupId)),
            ];
        }

        return $busy;
    }

    /**
     * Advertencias informativas del torneo. Ninguna desplaza grupos ni libera
     * mesas:
     *  - `player_conflict`: un jugador con partidos abiertos en dos grupos que
     *    ya juegan (conflicto sobrevenido).
     *  - `no_disputable_games`: un grupo con mesa y habilitación excepcional
     *    que no tiene partidos disputables (sus partidos abiertos tienen algún
     *    integrante sin acreditar). Conserva la mesa.
     *
     * @return list<array<string, mixed>>
     */
    public function warnings(): array
    {
        $warnings = array_map(
            fn (array $conflict): array => [
                'code' => 'player_conflict',
                'player_id' => $conflict['player_id'],
                'display_name' => $this->playerNames[$conflict['player_id']] ?? '',
                'group_ids' => $conflict['group_ids'],
            ],
            $this->availability->conflicts(),
        );

        foreach ($this->groups as $groupId => $group) {
            $evaluation = $this->evaluations[(int) $groupId] ?? null;

            if ($evaluation === null
                || $evaluation->finished
                || $group->playing_table_id === null
                || ! $group->hasCheckInException()
                || $evaluation->disputableGameIds !== []) {
                continue;
            }

            $warnings[] = [
                'code' => 'no_disputable_games',
                'group_id' => (int) $groupId,
                'playing_table_id' => (int) $group->playing_table_id,
            ];
        }

        return $warnings;
    }

    /**
     * Advertencias que involucran al grupo.
     *
     * @return list<array<string, mixed>>
     */
    public function warningsFor(int $groupId): array
    {
        return array_values(array_filter(
            $this->warnings(),
            static fn (array $warning): bool => in_array($groupId, $warning['group_ids'] ?? [], true)
                || ($warning['group_id'] ?? null) === $groupId,
        ));
    }

    public function group(int $groupId): ?Group
    {
        return $this->groups->get($groupId);
    }

    /**
     * Grupos de singles y dobles del torneo, por id ascendente.
     *
     * @return Collection<int, Group>
     */
    public function groups(): Collection
    {
        return $this->groups;
    }

    /**
     * @return array{group_id: int, group_name: string, competition_name: string, playing_table: array{id: int, number: int, display_name: string}|null}
     */
    private function busyIn(Group $group): array
    {
        $table = $group->playingTable;

        return [
            'group_id' => (int) $group->id,
            'group_name' => $group->name,
            'competition_name' => (string) $group->competition->name,
            'playing_table' => $table instanceof PlayingTable
                ? ['id' => (int) $table->id, 'number' => (int) $table->number, 'display_name' => $table->displayName()]
                : null,
        ];
    }
}
