<?php

namespace App\Support\Group;

use App\Models\CompetitionEntryMember;
use App\Models\Game;
use App\Models\Group;
use App\Support\PlayingTable\TableAllocation;
use Illuminate\Validation\ValidationException;

/**
 * Regla 7 de TABLES-3: mientras un grupo tenga la habilitación excepcional
 * activa, no se cargan sets de partidos con algún integrante sin acreditar
 * (en dobles, los dos integrantes de cada pareja). Fuera de la habilitación
 * no aplica, y tampoco a las correcciones de partidos finalizados.
 *
 * Debe invocarse dentro de la transacción de la carga, con el grupo tomado
 * en modo compartido antes del partido. Los integrantes se leen con lock
 * compartido (lectura actual, no la vista consistente de la transacción), por
 * id ascendente: una acreditación o su reversión concurrente termina antes de
 * esta lectura o espera al commit de la carga.
 */
final class GroupCheckInExceptionSetGuard
{
    public static function ensureCanRecordSet(Game $game, ?Group $lockedGroup): void
    {
        if (! TableAllocation::enabled()) {
            return;
        }

        if ($lockedGroup === null || ! $lockedGroup->hasCheckInException()) {
            return;
        }

        $entryIds = array_values(array_filter(
            [(int) $game->entry1_id, (int) $game->entry2_id],
            static fn (int $entryId): bool => $entryId > 0,
        ));

        if (count($entryIds) < 2 || ! self::allMembersCheckedIn($game, $entryIds)) {
            throw ValidationException::withMessages([
                'game' => [GroupPlayingTableGuard::SET_BLOCKED_BY_CHECK_IN_EXCEPTION_MESSAGE],
            ]);
        }
    }

    /**
     * @param  list<int>  $entryIds
     */
    private static function allMembersCheckedIn(Game $game, array $entryIds): bool
    {
        // Ids primero y lock por clave primaria: mismo orden (id ascendente)
        // que las actualizaciones masivas de acreditación.
        $memberIds = CompetitionEntryMember::query()
            ->whereIn('competition_entry_id', $entryIds)
            ->pluck('id')
            ->all();

        $members = CompetitionEntryMember::query()
            ->whereKey($memberIds)
            ->orderBy('id')
            ->sharedLock()
            ->get(['id', 'competition_entry_id', 'checked_in_at']);

        $expected = $game->competition->expectedMemberCount();

        foreach ($entryIds as $entryId) {
            $entryMembers = $members->where('competition_entry_id', $entryId);

            if ($entryMembers->count() < $expected
                || $entryMembers->contains(static fn (CompetitionEntryMember $member): bool => ! $member->isCheckedIn())) {
                return false;
            }
        }

        return true;
    }
}
