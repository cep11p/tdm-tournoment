import { execFile } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

const execFileAsync = promisify(execFile)

const supportDir = dirname(fileURLToPath(import.meta.url))

export const repoRoot = resolve(supportDir, '../../..')

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function runsRoot() {
  return join(repoRoot, 'backend/tests/E2e/.runtime/runs')
}

export function runDirectory() {
  const runId = process.env.E2E_RUN_ID ?? ''

  if (!RUN_ID.test(runId)) {
    throw new Error('Falta E2E_RUN_ID. La suite aislada se ejecuta con npm run test:e2e:isolated.')
  }

  return join(runsRoot(), runId)
}

export function runToken() {
  const token = process.env.E2E_RUN_TOKEN ?? ''

  if (!/^[0-9a-f]{64}$/.test(token)) {
    throw new Error('Falta el token de la ejecución. La suite aislada se ejecuta con npm run test:e2e:isolated.')
  }

  return token
}

export async function atomicWrite(path, contents) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmp, contents, { mode: 0o600, flag: 'wx' })
  await rename(tmp, path)
}

export function readJson(path) {
  if (!existsSync(path)) {
    return null
  }

  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function lastJson(stdout) {
  const line = stdout
    .trim()
    .split('\n')
    .findLast((item) => item.startsWith('{'))

  if (!line) {
    throw new Error('La comprobación E2E no devolvió JSON.')
  }

  return JSON.parse(line)
}

export async function dockerPhp(script, args = [], { timeout = 120_000 } = {}) {
  try {
    return await execFileAsync(
      'docker',
      ['compose', '-f', 'docker-compose.e2e.yml', 'exec', '-T', 'app-e2e', 'php', script, ...args],
      { cwd: repoRoot, timeout, maxBuffer: 4_000_000 },
    )
  } catch (error) {
    const stderr = typeof error.stderr === 'string' ? error.stderr.trim() : ''
    const stdout = typeof error.stdout === 'string' ? error.stdout.trim() : ''
    const detail = stderr || stdout || error.message
    const wrapped = new Error(detail)
    wrapped.stdout = stdout
    wrapped.stderr = stderr
    wrapped.code = error.code
    throw wrapped
  }
}

export async function lockHeldBy() {
  const { stdout } = await dockerPhp('tests/E2e/bin/lock-status.php')
  return lastJson(stdout).owner ?? null
}

export async function assertLockOwned() {
  const runId = process.env.E2E_RUN_ID ?? ''
  runDirectory()

  try {
    const { stdout } = await dockerPhp('tests/E2e/bin/lock-status.php', [runId])
    const body = lastJson(stdout)

    if (body.owned !== true) {
      throw new Error('Esta ejecución no es dueña del lock.')
    }
  } catch (error) {
    throw new Error(`Se perdió el lock de tdm_e2e. No hay reset. ${error.message}`)
  }
}

function sleep(ms) {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms)
  })
}

async function waitResult(id, timeoutMs) {
  const directory = runDirectory()
  const started = Date.now()

  while (Date.now() - started < timeoutMs) {
    if (readJson(join(directory, 'lost.json'))?.lost === true) {
      throw new Error('Se perdió el lock de tdm_e2e. No hay reset.')
    }

    const result = readJson(join(directory, 'result.json'))

    if (result?.id === id) {
      return result
    }

    await sleep(200)
  }

  throw new Error('El supervisor no respondió. No hay reset.')
}

function baselinePath() {
  return join(runDirectory(), 'baseline.json')
}

export async function markBaselineFresh() {
  await atomicWrite(baselinePath(), JSON.stringify({ fresh: true }))
}

export async function prepareScenario() {
  if (readJson(baselinePath())?.fresh === true) {
    await atomicWrite(baselinePath(), JSON.stringify({ fresh: false }))
    console.error('reset tdm_e2e: se reutiliza el del arranque')
    return
  }

  await resetDatabase()
}

export async function resetDatabase() {
  const started = Date.now()
  await assertLockOwned()

  const directory = runDirectory()
  const commandPath = join(directory, 'command.json')

  if (existsSync(commandPath)) {
    throw new Error('Ya hay un comando en curso. No se envía otro reset.')
  }

  const id = randomUUID()

  await atomicWrite(
    commandPath,
    JSON.stringify({
      id,
      op: 'reset',
      runId: process.env.E2E_RUN_ID,
      token: runToken(),
    }),
  )

  const result = await waitResult(id, 300_000)

  if (result.ok !== true) {
    throw new Error(result.error || 'El reset no terminó.')
  }

  await assertLockOwned()

  const seconds = ((Date.now() - started) / 1000).toFixed(1)
  console.error(`reset tdm_e2e: ${seconds}s`)
}

export async function listTournaments() {
  const { stdout } = await dockerPhp('tests/E2e/bin/tournaments.php')
  const body = lastJson(stdout)

  if (body.database !== 'tdm_e2e' || !Array.isArray(body.names)) {
    throw new Error('El listado no salió de tdm_e2e.')
  }

  return body
}
