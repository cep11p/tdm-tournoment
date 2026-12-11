import path from 'node:path'

const SPEC = /^(.*\.spec\.js)(?::\d+(?::\d+)?)?$/
const WITH_VALUE = new Set(['--grep', '--grep-invert', '-g'])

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

export function selectPlaywrightArgs(argv, frontendDir) {
  if (!Array.isArray(argv)) {
    throw new Error('La selección de pruebas no es una lista.')
  }

  const accepted = []

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]

    if (arg === '--') {
      continue
    }

    if (arg.startsWith('--grep=') || arg.startsWith('--grep-invert=')) {
      if (arg.slice(arg.indexOf('=') + 1) === '') {
        throw new Error(`Falta el patrón de ${arg.split('=')[0]}.`)
      }

      accepted.push(arg)
      continue
    }

    if (WITH_VALUE.has(arg)) {
      const value = argv[index + 1]

      if (value === undefined || value === '' || value.startsWith('-')) {
        throw new Error(`Falta el patrón de ${arg}.`)
      }

      accepted.push(arg, value)
      index += 1
      continue
    }

    if (arg.startsWith('-')) {
      throw new Error(`Argumento no permitido en la suite aislada: ${arg}`)
    }

    accepted.push(positional(arg, frontendDir))
  }

  return accepted
}
