<?php

namespace App\Support\Group;

use App\Enums\GroupTableIneligibilityReason;

/**
 * Resultado inmutable de GroupTableEligibility.
 */
final class GroupTableEligibilityResult
{
    /**
     * @param  bool  $supported  Singles o dobles con fase de grupos.
     * @param  bool  $allocationOpen  Torneo no finalizado y competencia sin llave.
     * @param  bool  $finished  Con partidos y sin partidos abiertos.
     * @param  list<GroupTableIneligibilityReason>  $reasons  Solo para grupos sin finalizar.
     * @param  list<int>  $openGameIds  Partidos pending o in_progress, no BYE.
     * @param  list<int>  $disputableGameIds  Abiertos, con ambos lados activos y acreditados.
     * @param  list<array{competition_entry_id: int, display_name: string, player_ids: list<int>}>  $missingCheckIns
     * @param  list<int>  $openGamePlayerIds  Jugadores con partidos abiertos en el grupo.
     */
    public function __construct(
        public readonly int $groupId,
        public readonly bool $supported,
        public readonly bool $allocationOpen,
        public readonly bool $checkInException,
        public readonly bool $finished,
        public readonly bool $eligible,
        public readonly array $reasons,
        public readonly array $openGameIds,
        public readonly array $disputableGameIds,
        public readonly array $missingCheckIns,
        public readonly array $openGamePlayerIds = [],
    ) {}

    public function hasOpenGames(): bool
    {
        return $this->openGameIds !== [];
    }

    public function hasReason(GroupTableIneligibilityReason $reason): bool
    {
        return in_array($reason, $this->reasons, true);
    }

    /**
     * @return list<array{code: string, message: string}>
     */
    public function reasonsPayload(): array
    {
        return array_map(
            static fn (GroupTableIneligibilityReason $reason): array => [
                'code' => $reason->value,
                'message' => $reason->message(),
            ],
            $this->reasons,
        );
    }
}
