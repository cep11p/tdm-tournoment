const COMPETITION_PATH = /^\/p\/([^/?#]+)\/competitions\/(\d+)(?:[/?#]|$)/

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return ''
  }
}

// history.state lo escribe vue-router: `scroll` es la posición al salir y `forward` la ruta abierta después.
export function publicReturnTarget(state, publicId) {
  const top = finiteNumber(state?.scroll?.top)
  const left = finiteNumber(state?.scroll?.left)
  const match = typeof state?.forward === 'string' ? COMPETITION_PATH.exec(state.forward) : null

  if (top == null || !match || !publicId || safeDecode(match[1]) !== publicId) {
    return null
  }

  return { top, left: left ?? 0, competitionId: match[2] }
}
