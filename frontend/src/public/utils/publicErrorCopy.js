const SUBJECTS = {
  tournament: {
    network: 'No hay conexión para consultar el torneo.',
    server: 'No se pudo consultar este torneo.',
  },
  competitions: {
    network: 'No hay conexión para consultar las competencias.',
    server: 'No se pudieron consultar las competencias de este torneo.',
  },
  competition: {
    network: 'No hay conexión para consultar la competencia.',
    server: 'No se pudo consultar esta competencia.',
  },
  groups: {
    network: 'No hay conexión para consultar los grupos.',
    server: 'No se pudieron consultar los grupos de esta competencia.',
  },
  knockout: {
    network: 'No hay conexión para consultar las eliminatorias.',
    server: 'No se pudieron consultar las eliminatorias de esta competencia.',
  },
  results: {
    network: 'No hay conexión para consultar los resultados.',
    server: 'No se pudieron consultar los resultados de esta competencia.',
  },
}

export const PUBLIC_RATE_LIMIT_TITLE = 'Demasiadas consultas'
export const PUBLIC_RATE_LIMIT_MESSAGE = 'Esperá un momento e intentá de nuevo.'
export const PUBLIC_NETWORK_TITLE = 'Sin conexión'
export const PUBLIC_SERVER_TITLE = 'No se pudo completar la consulta'

// Errores con reintento manual: 404 tiene su propio estado y no entra acá.
export function publicErrorCopy(kind, subject) {
  const messages = SUBJECTS[subject]

  if (!messages) {
    return null
  }

  if (kind === 'rate_limit') {
    return { kind, tone: 'warning', title: PUBLIC_RATE_LIMIT_TITLE, message: PUBLIC_RATE_LIMIT_MESSAGE }
  }

  if (kind === 'network') {
    return { kind, tone: 'danger', title: PUBLIC_NETWORK_TITLE, message: messages.network }
  }

  if (typeof kind !== 'string' || kind === '') {
    return null
  }

  return { kind: kind === 'malformed' ? 'malformed' : 'server', tone: 'danger', title: PUBLIC_SERVER_TITLE, message: messages.server }
}
