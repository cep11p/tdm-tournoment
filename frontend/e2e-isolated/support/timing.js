import { test } from './fixture.js'

export function createPhaseTimer(scenarioId) {
  const timings = []
  const started = Date.now()

  async function phase(title, body) {
    const phaseStarted = Date.now()
    await test.step(title, body)
    const seconds = ((Date.now() - phaseStarted) / 1000).toFixed(1)
    timings.push(`${title}: ${seconds}s`)
    console.error(`${scenarioId} fase ${title}: ${seconds}s`)
  }

  async function finish() {
    const total = ((Date.now() - started) / 1000).toFixed(1)
    timings.push(`total: ${total}s`)
    console.error(`${scenarioId} total: ${total}s`)
    await test.info().attach('tiempos.txt', {
      body: timings.join('\n'),
      contentType: 'text/plain',
    })
  }

  return { phase, finish }
}
