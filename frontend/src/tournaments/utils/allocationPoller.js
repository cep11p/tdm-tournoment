/**
 * Actualización periódica de una lectura (vista de mesas y panel del grupo).
 *
 * - Una sola solicitud en curso: las actualizaciones simultáneas comparten la
 *   misma promesa.
 * - Las respuestas que llegan después de un dato más nuevo (por ejemplo, la
 *   respuesta de una acción del organizador) se descartan.
 * - Los ciclos automáticos se saltean mientras `shouldSkip()` sea verdadero
 *   (modal abierto) o la pestaña esté oculta; la actualización manual no.
 * - Con `visibility`, al volver a la pestaña se lee de inmediato.
 * - `stop()` cancela el temporizador, quita el listener e ignora la respuesta
 *   pendiente. Después de `stop()`, `start()` lanza una lectura nueva aunque la
 *   anterior no haya terminado (cambio de grupo).
 */
export function createAllocationPoller({
  fetch,
  onData,
  onError = () => {},
  onLoadingChange = () => {},
  intervalMs,
  shouldSkip = () => false,
  visibility = null,
  // Envoltorios: en el navegador, setTimeout/clearTimeout invocados como
  // métodos de otro objeto lanzan TypeError ("Illegal invocation").
  timers = {
    setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
    clearTimeout: (handle) => globalThis.clearTimeout(handle),
  },
}) {
  let timer = null
  let inFlight = null
  let generation = 0
  let running = false

  const isHidden = () => Boolean(visibility?.isHidden())

  const schedule = () => {
    timers.clearTimeout(timer)
    timer = running ? timers.setTimeout(tick, intervalMs) : null
  }

  const refresh = () => {
    if (inFlight) {
      return inFlight
    }

    const requestGeneration = generation
    const isCurrent = () => running && requestGeneration === generation
    onLoadingChange(true)

    // fetch() se invoca ya: los datos que usa (por ejemplo, el grupo) se
    // toman en este momento y no después de un cambio.
    let pending

    try {
      pending = Promise.resolve(fetch())
    } catch (error) {
      pending = Promise.reject(error)
    }

    const request = pending
      .then(
        (data) => {
          if (isCurrent()) {
            generation += 1
            onData(data)
          }
        },
        (error) => {
          if (isCurrent()) {
            onError(error)
          }
        },
      )
      .finally(() => {
        // Una solicitud abandonada por stop() no toca el estado de la nueva.
        if (inFlight === request) {
          inFlight = null
          onLoadingChange(false)
        }
      })

    inFlight = request

    return request
  }

  async function tick() {
    if (!running) {
      return
    }

    if (!shouldSkip() && !isHidden()) {
      await refresh()
    }

    schedule()
  }

  // La respuesta pendiente se descarta (generation ya cambió) y la próxima
  // lectura no la reutiliza.
  const abandonInFlight = () => {
    if (inFlight) {
      inFlight = null
      onLoadingChange(false)
    }
  }

  const handleVisibilityChange = () => {
    if (running && !isHidden() && !shouldSkip()) {
      refresh().then(schedule)
    }
  }

  return {
    /** Primera lectura inmediata y ciclo periódico. */
    start() {
      running = true
      visibility?.target?.addEventListener('visibilitychange', handleVisibilityChange)
      const first = refresh()
      schedule()
      return first
    },

    stop() {
      running = false
      generation += 1
      timers.clearTimeout(timer)
      timer = null
      visibility?.target?.removeEventListener('visibilitychange', handleVisibilityChange)
      abandonInFlight()
    },

    /** Actualización manual: reinicia el ciclo para no repetir enseguida. */
    async refreshNow() {
      await refresh()
      schedule()
    },

    /** Dato más nuevo obtenido por otra vía (respuesta de una acción). */
    accept(data) {
      generation += 1
      abandonInFlight()
      onData(data)
      schedule()
    },

    isRunning: () => running,
  }
}

/**
 * Visibilidad de la pestaña del navegador para `createAllocationPoller`.
 */
export function documentVisibility(doc = globalThis.document) {
  if (!doc) {
    return null
  }

  return {
    target: doc,
    isHidden: () => doc.visibilityState === 'hidden',
  }
}
