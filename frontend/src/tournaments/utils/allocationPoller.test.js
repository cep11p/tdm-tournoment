import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { createAllocationPoller, documentVisibility } from './allocationPoller.js'

/** Temporizadores manuales: `fire()` ejecuta el último programado. */
function fakeTimers() {
  let next = null
  let id = 0

  return {
    setTimeout(callback) {
      id += 1
      next = { id, callback }
      return id
    },
    clearTimeout(timerId) {
      if (next && next.id === timerId) {
        next = null
      }
    },
    pending: () => next !== null,
    async fire() {
      const current = next
      next = null
      await current?.callback()
    },
  }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const setup = (overrides = {}) => {
  const timers = fakeTimers()
  const received = []
  const errors = []
  const loading = []
  let calls = 0
  const poller = createAllocationPoller({
    fetch: overrides.fetch ?? (async () => ({ version: ++calls })),
    onData: (data) => received.push(data),
    onError: (error) => errors.push(error),
    onLoadingChange: (value) => loading.push(value),
    shouldSkip: overrides.shouldSkip,
    visibility: overrides.visibility ?? null,
    intervalMs: overrides.intervalMs ?? 25_000,
    timers,
  })

  return { poller, timers, received, errors, loading, calls: () => calls }
}

describe('actualización periódica de mesas', () => {
  it('lee al iniciar y en cada ciclo, con indicador de carga', async () => {
    const { poller, timers, received, loading } = setup()

    await poller.start()
    assert.deepEqual(received, [{ version: 1 }])
    assert.equal(timers.pending(), true)

    await timers.fire()
    assert.deepEqual(received, [{ version: 1 }, { version: 2 }])
    assert.deepEqual(loading, [true, false, true, false])
    assert.equal(timers.pending(), true)
  })

  it('no lanza solicitudes simultáneas', async () => {
    const pending = deferred()
    let calls = 0
    const { poller, received } = setup({
      fetch: () => {
        calls += 1
        return pending.promise
      },
    })

    const first = poller.start()
    const second = poller.refreshNow()
    pending.resolve({ version: 1 })
    await Promise.all([first, second])

    assert.equal(calls, 1)
    assert.deepEqual(received, [{ version: 1 }])
  })

  it('saltea los ciclos automáticos mientras hay un modal abierto', async () => {
    let modalOpen = false
    const { poller, timers, calls } = setup({ shouldSkip: () => modalOpen })

    await poller.start()
    modalOpen = true
    await timers.fire()
    assert.equal(calls(), 1)
    assert.equal(timers.pending(), true, 'sigue programado')

    modalOpen = false
    await timers.fire()
    assert.equal(calls(), 2)
  })

  it('una respuesta vieja no pisa el resultado de una acción', async () => {
    const pending = deferred()
    const { poller, received } = setup({ fetch: () => pending.promise })

    const load = poller.start()
    poller.accept({ version: 'acción' })
    pending.resolve({ version: 'vieja' })
    await load

    assert.deepEqual(received, [{ version: 'acción' }])
  })

  it('informa errores de conexión y sigue intentando', async () => {
    let fail = true
    const { poller, timers, received, errors } = setup({
      fetch: async () => {
        if (fail) {
          throw new Error('Network Error')
        }
        return { ok: true }
      },
    })

    await poller.start()
    assert.equal(errors.length, 1)
    assert.equal(timers.pending(), true)

    fail = false
    await timers.fire()
    assert.deepEqual(received, [{ ok: true }])
  })

  it('al detenerse cancela el ciclo e ignora respuestas pendientes', async () => {
    const pending = deferred()
    const { poller, timers, received } = setup({ fetch: () => pending.promise })

    const load = poller.start()
    poller.stop()
    pending.resolve({ version: 1 })
    await load

    assert.deepEqual(received, [])
    assert.equal(timers.pending(), false)
    assert.equal(poller.isRunning(), false)
  })
})

/** Pestaña simulada: EventTarget con visibilityState configurable. */
function fakeDocument(state = 'visible') {
  const target = new EventTarget()
  target.visibilityState = state
  let listeners = 0
  const add = target.addEventListener.bind(target)
  const remove = target.removeEventListener.bind(target)
  target.addEventListener = (...args) => {
    listeners += 1
    add(...args)
  }
  target.removeEventListener = (...args) => {
    listeners -= 1
    remove(...args)
  }
  target.setVisibility = (value) => {
    target.visibilityState = value
    target.dispatchEvent(new Event('visibilitychange'))
  }
  target.listenerCount = () => listeners
  return target
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

describe('visibilidad de la pestaña', () => {
  it('no actualiza con la pestaña oculta y lee al volver', async () => {
    const doc = fakeDocument()
    const { poller, timers, calls } = setup({ visibility: documentVisibility(doc) })

    await poller.start()
    doc.visibilityState = 'hidden'
    await timers.fire()
    assert.equal(calls(), 1, 'oculta: sin lectura')

    doc.setVisibility('visible')
    await flush()
    assert.equal(calls(), 2, 'al volver lee de inmediato')
  })

  it('al volver con un modal abierto no lee', async () => {
    const doc = fakeDocument()
    let modalOpen = false
    const { poller, calls } = setup({
      visibility: documentVisibility(doc),
      shouldSkip: () => modalOpen,
    })

    await poller.start()
    modalOpen = true
    doc.setVisibility('hidden')
    doc.setVisibility('visible')
    await flush()
    assert.equal(calls(), 1)
  })

  it('al desmontar quita el listener y el temporizador', async () => {
    const doc = fakeDocument()
    const { poller, timers, calls } = setup({ visibility: documentVisibility(doc) })

    await poller.start()
    assert.equal(doc.listenerCount(), 1)

    poller.stop()
    assert.equal(doc.listenerCount(), 0)
    assert.equal(timers.pending(), false)

    doc.setVisibility('visible')
    await flush()
    assert.equal(calls(), 1, 'sin lecturas después de detenerse')
  })

  it('sin documento no hay visibilidad', () => {
    assert.equal(documentVisibility(null), null)
  })
})

describe('panel del grupo: cambio de grupo y respuestas fuera de orden', () => {
  it('una respuesta pendiente del grupo anterior no pisa al nuevo', async () => {
    const pendingByGroup = { 1: deferred(), 2: deferred() }
    let currentGroup = 1
    const requested = []
    const { poller, received, loading } = setup({
      intervalMs: 30_000,
      fetch: () => {
        requested.push(currentGroup)
        return pendingByGroup[currentGroup].promise
      },
    })

    const first = poller.start()

    // Cambia el grupo con la lectura del grupo 1 todavía en curso.
    poller.stop()
    currentGroup = 2
    const second = poller.start()

    assert.deepEqual(requested, [1, 2], 'la nueva lectura no espera a la anterior')

    pendingByGroup[2].resolve({ group_id: 2 })
    await second
    pendingByGroup[1].resolve({ group_id: 1 })
    await first

    assert.deepEqual(received, [{ group_id: 2 }])
    assert.equal(loading.at(-1), false, 'la respuesta vieja no altera el indicador de carga')
  })

  it('después de una acción, una actualización manual lanza una lectura nueva', async () => {
    const stale = deferred()
    let calls = 0
    const { poller, received } = setup({
      fetch: () => {
        calls += 1
        return calls === 1 ? stale.promise : Promise.resolve({ version: 'nueva' })
      },
    })

    const load = poller.start()
    poller.accept({ version: 'acción' })
    await poller.refreshNow()
    stale.resolve({ version: 'vieja' })
    await load

    assert.equal(calls, 2)
    assert.deepEqual(received, [{ version: 'acción' }, { version: 'nueva' }])
  })

  it('un error de conexión no reemplaza los últimos datos', async () => {
    let fail = false
    const { poller, timers, received, errors } = setup({
      fetch: async () => {
        if (fail) {
          throw new Error('Network Error')
        }
        return { group_id: 1 }
      },
    })

    await poller.start()
    fail = true
    await timers.fire()

    assert.deepEqual(received, [{ group_id: 1 }])
    assert.equal(errors.length, 1)
    assert.equal(timers.pending(), true, 'sigue intentando')
  })

  it('respeta el intervalo configurado', async () => {
    const delays = []
    const poller = createAllocationPoller({
      fetch: async () => ({}),
      onData: () => {},
      intervalMs: 30_000,
      timers: {
        setTimeout: (_callback, delay) => {
          delays.push(delay)
          return delays.length
        },
        clearTimeout: () => {},
      },
    })

    await poller.start()
    poller.stop()
    assert.deepEqual(delays, [30_000])
  })
})

/**
 * En el navegador, setTimeout y clearTimeout exigen `this === window`:
 * invocarlos como métodos de otro objeto lanza TypeError ("Illegal
 * invocation"). Node no lo valida, así que se reemplazan por versiones que
 * reproducen esa validación.
 */
function withBrowserLikeTimers(run) {
  const original = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout }
  const invalidCalls = []

  const strict = (name) =>
    function strictTimer(...args) {
      if (this !== undefined && this !== globalThis) {
        invalidCalls.push(name)
        throw new TypeError(`'${name}' called on an object that does not implement interface Window.`)
      }

      return original[name].apply(globalThis, args)
    }

  globalThis.setTimeout = strict('setTimeout')
  globalThis.clearTimeout = strict('clearTimeout')

  return Promise.resolve()
    .then(() => run(invalidCalls))
    .finally(() => {
      globalThis.setTimeout = original.setTimeout
      globalThis.clearTimeout = original.clearTimeout
    })
}

describe('temporizadores por defecto (navegador)', () => {
  it('invoca setTimeout y clearTimeout con el contexto global', () =>
    withBrowserLikeTimers(async (invalidCalls) => {
      const received = []
      // Sin `timers`: usa los temporizadores nativos, como las vistas.
      const poller = createAllocationPoller({
        fetch: async () => ({ version: received.length + 1 }),
        onData: (data) => received.push(data),
        intervalMs: 60_000,
      })

      try {
        await poller.start()
        await poller.refreshNow()
        poller.accept({ version: 'acción' })
      } finally {
        poller.stop()
      }

      assert.deepEqual(invalidCalls, [])
      assert.deepEqual(received, [{ version: 1 }, { version: 2 }, { version: 'acción' }])
    }))
})
