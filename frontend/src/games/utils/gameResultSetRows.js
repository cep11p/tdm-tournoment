export function buildGameResultSetRows(game) {
  const maxSets = game?.best_of || 3
  const existingSets = [...(game?.sets || [])].sort(
    (left, right) => left.set_number - right.set_number,
  )

  return Array.from({ length: maxSets }, (_, index) => {
    const setNumber = index + 1
    const existing = existingSets.find((currentSet) => currentSet.set_number === setNumber)

    return {
      setNumber,
      player1Score: existing ? String(existing.player1_score) : '',
      player2Score: existing ? String(existing.player2_score) : '',
      locked: Boolean(existing),
    }
  })
}
