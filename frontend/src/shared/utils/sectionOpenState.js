const STORAGE_PREFIX = 'tdm.sectionOpen'

export function sectionStorageKey(viewType, entityId, sectionKey) {
  return `${STORAGE_PREFIX}:${viewType}:${String(entityId)}:${sectionKey}`
}

function storage() {
  try {
    return globalThis.sessionStorage ?? null
  } catch {
    return null
  }
}

export function readSectionPreference(viewType, entityId, sectionKey) {
  const store = storage()

  if (!store || entityId == null || entityId === '') {
    return null
  }

  try {
    const raw = store.getItem(sectionStorageKey(viewType, entityId, sectionKey))

    if (raw == null || raw === '') {
      return null
    }

    const parsed = JSON.parse(raw)

    if (!parsed || typeof parsed !== 'object' || typeof parsed.open !== 'boolean') {
      return null
    }

    if (parsed.context != null && typeof parsed.context !== 'string') {
      return null
    }

    return {
      open: parsed.open,
      context: parsed.context ?? '',
    }
  } catch {
    return null
  }
}

export function writeSectionPreference(viewType, entityId, sectionKey, open, context = '') {
  const store = storage()

  if (!store || entityId == null || entityId === '') {
    return
  }

  try {
    store.setItem(
      sectionStorageKey(viewType, entityId, sectionKey),
      JSON.stringify({
        open: Boolean(open),
        context: String(context ?? ''),
      }),
    )
  } catch {
    // sessionStorage puede no estar disponible
  }
}

export function resolveSectionOpen({ stored, context, defaultOpen, forceOpen = false } = {}) {
  const contextKey = String(context ?? '')
  const matchesContext = Boolean(stored && stored.context === contextKey)

  // Una advertencia nueva abre la sección; si el organizador ya eligió
  // en este mismo contexto, se respeta esa preferencia.
  if (forceOpen && !matchesContext) {
    return true
  }

  if (matchesContext) {
    return stored.open
  }

  return Boolean(defaultOpen)
}
