import path from 'node:path'

const SPEC = /^(.*\.spec\.js)(?::\d+(?::\d+)?)?$/
const WITH_VALUE = new Set(['--grep', '--grep-invert', '-g'])
const SLOW_MO_VALUE = /^[1-9][0-9]*$/

function suiteRoot(frontendDir) {
  return path.resolve(frontendDir, 'e2e-isolated')
}

function assertInsideSuite(token, frontendDir) {
  if (token.includes('\\') || token.includes('\0')) {
    throw new Error(`Argumento no permitido en la suite aislada: ${token}`)
  }

  const root = suiteRoot(frontendDir)
  const full = path.resolve(frontendDir, token)
  const rel = path.relative(root, full)

  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`La selección queda fuera de la suite aislada: ${token}`)
  }

  if (rel === 'support' || rel.startsWith(`support${path.sep}`)) {
    throw new Error(`La selección no puede entrar en support: ${token}`)
  }
}

function positional(token, frontendDir) {
  const spec = SPEC.exec(token)

  if (spec) {
    assertInsideSuite(spec[1], frontendDir)
    return token
  }

  if (token.includes(':') || path.basename(token).includes('.')) {
    throw new Error(`Solo se aceptan .spec.js de la suite aislada: ${token}`)
  }

  assertInsideSuite(token, frontendDir)
  return token
}

function parseSlowMo(raw) {
  if (raw === undefined || raw === '' || raw.startsWith('-')) {
    throw new Error('Falta el valor de --slow-mo.')
  }

  if (!SLOW_MO_VALUE.test(raw)) {
    throw new Error('El valor de --slow-mo tiene que ser un entero entre 1 y 1000.')
  }

  const value = Number(raw)

  if (value < 1 || value > 1000) {
    throw new Error('El valor de --slow-mo tiene que ser un entero entre 1 y 1000.')
  }

  return value
}

export function assertGraphicalSession(headed, env = process.env) {
  if (!headed) {
    return
  }

  const display = typeof env.DISPLAY === 'string' ? env.DISPLAY.trim() : ''
  const wayland = typeof env.WAYLAND_DISPLAY === 'string' ? env.WAYLAND_DISPLAY.trim() : ''

  if (!display && !wayland) {
    throw new Error('El modo visible necesita una sesión gráfica (DISPLAY o WAYLAND_DISPLAY).')
  }
}

export function selectPlaywrightArgs(argv, frontendDir) {
  if (!Array.isArray(argv)) {
    throw new Error('La selección de pruebas no es una lista.')
  }

  const playwrightArgs = []
  let headed = false
  let slowMo = 0
  let sawHeaded = false
  let sawSlowMo = false

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]

    if (arg === '--') {
      continue
    }

    if (arg === '--headed') {
      if (sawHeaded) {
        throw new Error('Argumento duplicado en la suite aislada: --headed')
      }

      sawHeaded = true
      headed = true
      continue
    }

    if (arg === '--slow-mo' || arg.startsWith('--slow-mo=')) {
      if (sawSlowMo) {
        throw new Error('Argumento duplicado en la suite aislada: --slow-mo')
      }

      sawSlowMo = true

      if (arg === '--slow-mo') {
        slowMo = parseSlowMo(argv[index + 1])
        index += 1
      } else {
        slowMo = parseSlowMo(arg.slice('--slow-mo='.length))
      }

      continue
    }

    if (arg.startsWith('--grep=') || arg.startsWith('--grep-invert=')) {
      if (arg.slice(arg.indexOf('=') + 1) === '') {
        throw new Error(`Falta el patrón de ${arg.split('=')[0]}.`)
      }

      playwrightArgs.push(arg)
      continue
    }

    if (WITH_VALUE.has(arg)) {
      const value = argv[index + 1]

      if (value === undefined || value === '' || value.startsWith('-')) {
        throw new Error(`Falta el patrón de ${arg}.`)
      }

      playwrightArgs.push(arg, value)
      index += 1
      continue
    }

    if (
      arg === '--reporter' ||
      arg.startsWith('--reporter=') ||
      arg === '--add-reporter' ||
      arg.startsWith('--add-reporter=') ||
      arg === '--output' ||
      arg.startsWith('--output=')
    ) {
      throw new Error(`Argumento no permitido en la suite aislada: ${arg}`)
    }

    if (arg.startsWith('-')) {
      throw new Error(`Argumento no permitido en la suite aislada: ${arg}`)
    }

    playwrightArgs.push(positional(arg, frontendDir))
  }

  if (slowMo > 0 && !headed) {
    throw new Error('--slow-mo requiere --headed.')
  }

  return { playwrightArgs, headed, slowMo }
}
