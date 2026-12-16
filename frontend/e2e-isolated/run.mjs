import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { heartbeatLive } from './support/protocol.js'
import { assertGraphicalSession, selectPlaywrightArgs } from './support/selection.js'
import {
  atomicWrite,
  dockerPhp,
  lockHeldBy,
  readJson,
  repoRoot,
  runsRoot,
} from './support/reset.js'

const frontendDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const envPath = join(frontendDir, 'e2e-isolated/.env.e2e')
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const runId = randomUUID()
const token = randomBytes(32).toString('hex')
const directory = join(runsRoot(), runId)

let supervisor = null
let playwright = null
let stopping = false
let cleaned = false

function parseEnvFile(text) {
  const env = {}

  for (const line of text.split('\n')) {
    const trimmed = line.trim()

    if (!trimmed || trimmed.startsWith('#')) {
      continue
    }

    const eq = trimmed.indexOf('=')

    if (eq === -1) {
      continue
    }

    let value = trimmed.slice(eq + 1).trim()

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }

    env[trimmed.slice(0, eq).trim()] = value
  }

  return env
}

function loadFileEnv() {
  if (!existsSync(envPath)) {
    throw new Error('Falta e2e-isolated/.env.e2e. Copiá e2e-isolated/.env.e2e.example y completalo.')
  }

  const env = parseEnvFile(readFileSync(envPath, 'utf8'))

  if (env.E2E_BASE_URL !== 'http://localhost:5174' && env.E2E_BASE_URL !== 'http://127.0.0.1:5174') {
    throw new Error('e2e-isolated/.env.e2e tiene que apuntar al puerto 5174.')
  }

  if (!env.E2E_ORGANIZER_USERNAME || !env.E2E_ORGANIZER_PASSWORD) {
    throw new Error('Faltan las credenciales en e2e-isolated/.env.e2e.')
  }

  return env
}

function sleep(ms) {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms)
  })
}

function docker(args, { timeout = 30_000 } = {}) {
  return new Promise((resolveCommand, reject) => {
    const child = spawn('docker', args, { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
    }, timeout)

    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('exit', (code) => {
      clearTimeout(timer)

      if (code === 0) {
        resolveCommand({ stdout, stderr })
        return
      }

      reject(new Error((stderr || stdout || `docker terminó con estado ${code}`).trim()))
    })
  })
}

async function containerShell(script) {
  return docker(['compose', '-f', 'docker-compose.e2e.yml', 'exec', '-T', 'app-e2e', 'sh', '-c', script])
}

async function killSupervisorPid(pid) {
  if (!Number.isInteger(pid) || pid <= 1) {
    throw new Error('El supervisor huérfano no tiene un pid utilizable.')
  }

  let cmdline = ''

  try {
    const { stdout } = await containerShell(`tr '\\0' ' ' < /proc/${pid}/cmdline`)
    cmdline = stdout
  } catch {
    return
  }

  if (!cmdline.includes('supervise.php')) {
    throw new Error('No se interrumpe un proceso que no es el supervisor E2E.')
  }

  await containerShell(`kill -KILL ${pid}`)
}

async function waitUntilLockFree() {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if ((await lockHeldBy()) === null) {
      return
    }

    await sleep(500)
  }

  throw new Error('El lock de tdm_e2e sigue tomado.')
}

function listOtherRuns() {
  if (!existsSync(runsRoot())) {
    return []
  }

  return readdirSync(runsRoot(), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && RUN_ID.test(entry.name) && entry.name !== runId)
    .map((entry) => entry.name)
}

async function inspectOtherRuns() {
  const heldBy = await lockHeldBy()
  const live = []
  const orphans = []

  for (const id of listOtherRuns()) {
    const dir = join(runsRoot(), id)
    const heartbeat = readJson(join(dir, 'heartbeat.json'))
    const owner = readJson(join(dir, 'owner.json'))
    const connectionId = Number(owner?.connectionId)
    const holds = heldBy !== null && connectionId === heldBy

    if (heartbeatLive(heartbeat) && holds) {
      live.push(id)
    } else if (!heartbeatLive(heartbeat) && holds) {
      orphans.push({ id, pid: Number(owner?.pid) })
    }
  }

  return { heldBy, live, orphans }
}

async function claimExclusiveRun() {
  const { heldBy, live, orphans } = await inspectOtherRuns()

  if (live.length > 0) {
    throw new Error('Otra ejecución E2E está en curso. Esta corrida no modifica sus archivos.')
  }

  if (heldBy !== null && orphans.length === 0) {
    throw new Error('Otra ejecución tiene el lock de tdm_e2e. Esta corrida no la modifica.')
  }

  for (const orphan of orphans) {
    await killSupervisorPid(orphan.pid)
  }

  if (orphans.length > 0) {
    await waitUntilLockFree()
  }
}

async function expectHttp(url, check) {
  let response

  try {
    response = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  } catch {
    throw new Error(`No responde ${url}.`)
  }

  if (!response.ok) {
    throw new Error(`${url} respondió ${response.status}.`)
  }

  if (response.url.includes(':5173') || response.url.includes(':8080') || response.url.includes('/realms/tdm/')) {
    throw new Error(`${url} terminó en el entorno de desarrollo.`)
  }

  if (check) {
    await check(response)
  }
}

async function expectAnonymousAdministrativeReadRejected() {
  const url = 'http://localhost:8081/api/v1/tournaments'
  let response

  try {
    response = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  } catch {
    throw new Error(`No responde ${url}.`)
  }

  if (response.url.includes(':5173') || response.url.includes(':8080') || response.url.includes('/realms/tdm/')) {
    throw new Error(`${url} terminó en el entorno de desarrollo.`)
  }

  if (response.status !== 401) {
    throw new Error(`${url} respondió ${response.status}; se esperaba 401.`)
  }
}

async function preflight(baseURL) {
  await expectHttp(baseURL, null)
  await expectHttp('http://localhost:8081/up', null)
  await expectAnonymousAdministrativeReadRejected()
  await expectHttp('http://localhost:8180/realms/tdm-e2e/.well-known/openid-configuration', async (response) => {
    const body = await response.json()

    if (body.issuer !== 'http://localhost:8180/realms/tdm-e2e') {
      throw new Error('El issuer de Keycloak no es el realm tdm-e2e.')
    }
  })

  const { stdout } = await dockerPhp('tests/E2e/bin/identify.php')

  for (const line of [
    'Base efectiva: tdm_e2e',
    'Usuario efectivo: tdm_e2e@',
    'Motor de mesas: desactivado',
    'Issuer: http://localhost:8180/realms/tdm-e2e',
  ]) {
    if (!stdout.includes(line)) {
      throw new Error(`La identidad E2E no cierra: falta "${line}".`)
    }
  }
}

function startSupervisor() {
  const child = spawn(
    'docker',
    [
      'compose',
      '-f',
      'docker-compose.e2e.yml',
      'exec',
      '-T',
      'app-e2e',
      'php',
      'tests/E2e/bin/supervise.php',
      runId,
    ],
    { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'] },
  )

  child.stdout.on('data', (chunk) => {
    process.stdout.write(chunk)
  })
  child.stderr.on('data', (chunk) => {
    const text = String(chunk)

    if (!text.includes(token)) {
      process.stderr.write(text)
    }
  })

  return child
}

async function waitUntilReady() {
  const started = Date.now()

  while (Date.now() - started < 120_000) {
    if (stopping) {
      throw new Error('La corrida se interrumpió antes de tomar el lock.')
    }

    if (readJson(join(directory, 'ready.json'))?.runId === runId) {
      return
    }

    if (supervisor?.exitCode !== null) {
      throw new Error('El supervisor no llegó a tomar el lock.')
    }

    await sleep(200)
  }

  throw new Error('El supervisor no anunció el lock a tiempo.')
}

function runPlaywright(env, playwrightArgs) {
  playwright = spawn('npx', ['playwright', 'test', '--config', 'playwright.isolated.config.js', ...playwrightArgs], {
    cwd: frontendDir,
    env,
    stdio: 'inherit',
  })

  supervisor?.on('exit', () => {
    if (!stopping && playwright?.exitCode === null) {
      playwright.kill('SIGTERM')
    }
  })

  return new Promise((resolveExit) => {
    playwright.on('exit', (code) => {
      resolveExit(code ?? 1)
    })
  })
}

async function releaseOwnedProcess() {
  const owner = readJson(join(directory, 'owner.json'))
  const connectionId = Number(owner?.connectionId)

  if (!Number.isInteger(connectionId)) {
    return
  }

  const heldBy = await lockHeldBy().catch(() => null)

  if (heldBy !== connectionId) {
    return
  }

  await killSupervisorPid(Number(owner.pid))
  await waitUntilLockFree()
}

async function cleanup() {
  if (cleaned) {
    return
  }

  cleaned = true
  stopping = true

  if (!existsSync(directory)) {
    return
  }

  const id = randomUUID()

  try {
    await atomicWrite(
      join(directory, 'command.json'),
      JSON.stringify({ id, op: 'stop', runId, token }),
    )
  } catch {
    // El directorio puede no existir si el arranque falló antes.
  }

  if (supervisor && supervisor.exitCode === null) {
    await Promise.race([
      new Promise((resolveExit) => {
        supervisor.on('exit', resolveExit)
      }),
      sleep(8_000),
    ])

    if (supervisor.exitCode === null) {
      supervisor.kill('SIGTERM')
      await sleep(1_000)

      if (supervisor.exitCode === null) {
        supervisor.kill('SIGKILL')
      }
    }
  }

  await releaseOwnedProcess().catch(() => {})
}

async function main() {
  const selection = selectPlaywrightArgs(process.argv.slice(2), frontendDir)
  assertGraphicalSession(selection.headed)
  const fileEnv = loadFileEnv()

  await claimExclusiveRun()
  await preflight(fileEnv.E2E_BASE_URL)

  await mkdir(directory, { recursive: true, mode: 0o700 })
  await atomicWrite(join(directory, 'gate.json'), JSON.stringify({ runId, token }))

  supervisor = startSupervisor()
  await waitUntilReady()

  const playwrightArgs = selection.headed
    ? [...selection.playwrightArgs, '--headed']
    : selection.playwrightArgs

  const childEnv = {
    ...process.env,
    ...fileEnv,
    E2E_RUN_ID: runId,
    E2E_RUN_TOKEN: token,
    E2E_EXPECT_TABLE_ALLOCATION: '',
    E2E_SLOW_MO: selection.slowMo > 0 ? String(selection.slowMo) : '',
  }

  delete childEnv.PWDEBUG
  delete childEnv.PWDEBUGIMPL
  delete childEnv.PW_TEST_REPORTER
  delete childEnv.PLAYWRIGHT_HTML_REPORT
  delete childEnv.PLAYWRIGHT_HTML_OUTPUT_DIR
  delete childEnv.PLAYWRIGHT_HTML_OPEN
  delete childEnv.PW_TEST_HTML_REPORT_OPEN
  delete childEnv.PLAYWRIGHT_LIST_PRINT_STEPS

  if (typeof childEnv.DEBUG === 'string' && /(^|[\s,])(pw:|\*)/.test(childEnv.DEBUG)) {
    delete childEnv.DEBUG
  }

  const code = await runPlaywright(childEnv, playwrightArgs)

  return code === 0 ? 0 : code || 1
}

process.on('SIGINT', () => {
  stopping = true
  playwright?.kill('SIGTERM')
  supervisor?.kill('SIGTERM')
})

process.on('SIGTERM', () => {
  stopping = true
  playwright?.kill('SIGTERM')
  supervisor?.kill('SIGTERM')
})

let exitCode = 1

try {
  exitCode = await main()
} catch (error) {
  const message = error instanceof Error ? error.message : 'La suite aislada no pudo arrancar.'

  if (!message.includes(token)) {
    console.error(message)
  } else {
    console.error('La suite aislada no pudo arrancar.')
  }

  exitCode = message.startsWith('Otra ejecución') ? 2 : 1
} finally {
  await cleanup()
}

process.exit(exitCode)
