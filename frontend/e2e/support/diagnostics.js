import { test as base, expect } from '@playwright/test'

import {
  closePathForTournament,
  isExpectedArmedHttpConsole,
  isExpectedCloseConsole,
  matchArmedCloseRejection,
  matchArmedHttpRejection,
} from './expectedHttp.js'

const API_PATH = '/api/v1/'

function redactDiagnostic(text) {
  return String(text ?? '')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted]')
    .replace(/((?:set-)?cookie|authorization)\s*[:=]\s*[^\s;]+/gi, '$1=[redacted]')
    .replace(
      /([?&](?:code|access_token|refresh_token|id_token|password|code_verifier|session_state)=)[^&\s]*/gi,
      '$1[redacted]',
    )
}

/**
 * Respuestas >= 400 que la aplicación usa como parte de su contrato y maneja
 * sin error. Se registran como esperadas, pero no hacen fallar la prueba.
 */
export const EXPECTED_HTTP_RESPONSES = [
  {
    status: 404,
    path: /\/api\/v1\/competitions\/\d+\/bracket$/,
    reason: 'competencia sin llave (BracketService.show devuelve null)',
  },
]

const expectedResponse = (status, url) =>
  EXPECTED_HTTP_RESPONSES.find((rule) => rule.status === status && rule.path.test(new URL(url).pathname))

/**
 * Registra problemas del navegador durante la prueba:
 *  - excepciones no capturadas (pageerror),
 *  - console.error y errores no manejados que informa Vue,
 *  - solicitudes a la API que fallan o responden >= 400.
 * El registro se adjunta siempre al reporte.
 */
export function collectDiagnostics(page) {
  const problems = []
  const expected = []
  const expectedCloseRejections = []
  let armedCloseRejection = null
  let armedHttpRejection = null

  page.on('pageerror', (error) => {
    problems.push(redactDiagnostic(`[pageerror] ${error.message}`))
  })

  page.on('console', (message) => {
    const text = message.text()

    if (message.type() === 'error') {
      // El navegador informa en consola cada respuesta >= 400: las esperadas no cuentan.
      const sourceUrl = message.location()?.url ?? ''
      const status = Number(text.match(/status of (\d{3})/)?.[1])

      if (status && sourceUrl && expectedResponse(status, sourceUrl)) {
        return
      }

      if (status && sourceUrl && isExpectedCloseConsole(armedCloseRejection, status, sourceUrl)) {
        return
      }

      if (status && sourceUrl && isExpectedArmedHttpConsole(armedHttpRejection, status, sourceUrl)) {
        return
      }

      problems.push(redactDiagnostic(`[console.error] ${text}`))
    } else if (message.type() === 'warning' && text.includes('[Vue warn]: Unhandled error')) {
      problems.push(redactDiagnostic(`[vue] ${text.split('\n')[0]}`))
    }
  })

  page.on('requestfailed', (request) => {
    if (request.url().includes(API_PATH)) {
      problems.push(
        redactDiagnostic(
          `[requestfailed] ${request.method()} ${request.url()} ${request.failure()?.errorText ?? ''}`.trim(),
        ),
      )
    }
  })

  page.on('response', (response) => {
    if (!response.url().includes(API_PATH) || response.status() < 400) {
      return
    }

    const line = redactDiagnostic(`[http ${response.status()}] ${response.request().method()} ${response.url()}`)
    const path = new URL(response.url()).pathname
    const method = response.request().method()

    if (
      matchArmedCloseRejection(armedCloseRejection, {
        method,
        status: response.status(),
        path,
      })
    ) {
      armedCloseRejection.consumed = true
      expectedCloseRejections.push({
        attempt: armedCloseRejection.attempt,
        method,
        status: response.status(),
        path,
        tournamentId: armedCloseRejection.tournamentId,
      })
      expected.push(
        `${line} — esperado: cierre bloqueado del torneo ${armedCloseRejection.tournamentId}, intento ${armedCloseRejection.attempt}`,
      )
      return
    }

    if (
      matchArmedHttpRejection(armedHttpRejection, {
        method,
        status: response.status(),
        path,
      })
    ) {
      armedHttpRejection.consumed = true
      expected.push(`${line} — esperado: ${armedHttpRejection.reason}`)
      return
    }

    const rule = expectedResponse(response.status(), response.url())

    if (rule) {
      expected.push(`${line} — esperado: ${rule.reason}`)
    } else {
      problems.push(line)
    }
  })

  return {
    problems,
    expected,
    expectedCloseRejections,
    allowExpectedCloseRejection({ tournamentId, attempt }) {
      if (!Number.isInteger(Number(tournamentId)) || Number(tournamentId) < 1) {
        throw new Error('El cierre esperado necesita el id del torneo.')
      }

      if (![1, 2, 3].includes(attempt)) {
        throw new Error(`El intento de cierre esperado debe ser 1, 2 o 3. Llegó ${attempt}.`)
      }

      armedCloseRejection = {
        method: 'POST',
        status: 422,
        path: closePathForTournament(tournamentId),
        tournamentId: Number(tournamentId),
        attempt,
        consumed: false,
      }
    },
    allowExpectedHttpRejection({ method, status, path, reason }) {
      if (typeof method !== 'string' || method === '') {
        throw new Error('El rechazo HTTP esperado necesita un método.')
      }

      if (!Number.isInteger(Number(status)) || Number(status) < 400) {
        throw new Error('El rechazo HTTP esperado necesita un código de error.')
      }

      if (typeof path !== 'string' || !path.startsWith('/')) {
        throw new Error('El rechazo HTTP esperado necesita la ruta.')
      }

      armedHttpRejection = {
        method,
        status: Number(status),
        path,
        reason: reason ?? 'respuesta HTTP esperada',
        consumed: false,
      }
    },
    expectClean() {
      expect(problems, 'sin errores JavaScript ni respuestas HTTP fallidas').toEqual([])
    },
  }
}

export const test = base.extend({
  diagnostics: async ({ page }, use, testInfo) => {
    const diagnostics = collectDiagnostics(page)
    await use(diagnostics)
    const body = [
      'Problemas:',
      ...(diagnostics.problems.length > 0 ? diagnostics.problems : ['(ninguno)']),
      '',
      'Respuestas esperadas:',
      ...(diagnostics.expected.length > 0 ? diagnostics.expected : ['(ninguna)']),
    ].join('\n')

    await testInfo.attach('diagnostico-navegador.txt', { body, contentType: 'text/plain' })
  },
})

export { expect }

/** Predicado para page.waitForResponse: GET a la API cuyo path termina en `suffix`. */
export function isApiGet(suffix) {
  return (response) =>
    response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith(suffix)
}
