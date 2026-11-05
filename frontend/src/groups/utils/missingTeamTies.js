const pairKey = (entry1Id, entry2Id) => {
  const [low, high] = [Number(entry1Id), Number(entry2Id)].sort((a, b) => a - b)
  return `${low}-${high}`
}

/**
 * Cantidad de enfrentamientos que faltan entre los equipos activos del grupo.
 * Los enfrentamientos contra equipos dados de baja no cuentan ni faltan.
 *
 * @param {Array<number|string>} activeEntryIds
 * @param {Array<object>} teamTies
 * @returns {number}
 */
export function countMissingTeamTies(activeEntryIds = [], teamTies = []) {
  const ids = [...new Set(activeEntryIds.map(Number).filter((id) => Number.isFinite(id) && id > 0))]
  const existingPairs = new Set()

  for (const teamTie of teamTies) {
    const entry1Id = teamTie?.entry1?.competition_entry_id
    const entry2Id = teamTie?.entry2?.competition_entry_id

    if (entry1Id == null || entry2Id == null) {
      continue
    }

    existingPairs.add(pairKey(entry1Id, entry2Id))
  }

  let missing = 0

  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      if (!existingPairs.has(pairKey(ids[i], ids[j]))) {
        missing++
      }
    }
  }

  return missing
}
