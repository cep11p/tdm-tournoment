import { test as base, expect } from '@playwright/test'

const API_PATH = '/api/v1/'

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

  page.on('pageerror', (error) => {
    problems.push(`[pageerror] ${error.message}`)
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

      problems.push(`[console.error] ${text}`)
    } else if (message.type() === 'warning' && text.includes('[Vue warn]: Unhandled error')) {
      problems.push(`[vue] ${text.split('\n')[0]}`)
    }
  })

  page.on('requestfailed', (request) => {
    if (request.url().includes(API_PATH)) {
      problems.push(`[requestfailed] ${request.method()} ${request.url()} ${request.failure()?.errorText ?? ''}`.trim())
    }
  })

  page.on('response', (response) => {
    if (!response.url().includes(API_PATH) || response.status() < 400) {
      return
    }

    const line = `[http ${response.status()}] ${response.request().method()} ${response.url()}`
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
