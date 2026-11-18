import httpClient from '../../services/httpClient'

const unwrap = (response) => response?.data?.data

/**
 * Asignación automática de mesas del torneo. Todas las operaciones responden
 * con la vista general ya actualizada.
 */
const TableAllocationService = {
  /** Lectura protegida (groups.manage). */
  async show(tournamentId) {
    const response = await httpClient.get(`/tournaments/${tournamentId}/table-allocation`)
    return unwrap(response) ?? null
  },

  async pause(tournamentId) {
    const response = await httpClient.post(`/tournaments/${tournamentId}/table-allocation/pause`)
    return unwrap(response) ?? null
  },

  async resume(tournamentId) {
    const response = await httpClient.post(`/tournaments/${tournamentId}/table-allocation/resume`)
    return unwrap(response) ?? null
  },

  async recalculate(tournamentId) {
    const response = await httpClient.post(
      `/tournaments/${tournamentId}/table-allocation/recalculate`,
    )
    return unwrap(response) ?? null
  },

  /**
   * Falla de mesa: la mesa queda inactiva. Con destino, el grupo afectado se
   * traslada; sin destino, vuelve a la espera conservando su turno.
   */
  async reportFailure(tournamentId, tableId, { targetPlayingTableId = null, reason = null } = {}) {
    const response = await httpClient.post(
      `/tournaments/${tournamentId}/playing-tables/${tableId}/failure`,
      { target_playing_table_id: targetPlayingTableId, reason },
    )
    return unwrap(response) ?? null
  },
}

export default TableAllocationService
