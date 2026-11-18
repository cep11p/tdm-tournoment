import { test } from '@playwright/test'

/**
 * Escenarios que dependen del estado de los datos demo (por ejemplo, que haya
 * un grupo jugando). Las pruebas no crean datos: si faltan, el escenario no se
 * ejecuta y eso no debe leerse como una validación aprobada.
 *
 *  - Por defecto la prueba queda **omitida** (skipped) con la anotación
 *    `sin-datos` y el motivo: el resumen la informa como «skipped», nunca
 *    como «passed».
 *  - Con `E2E_REQUIRE_DATA=1` la prueba **falla**: usarlo cuando la corrida
 *    debe validar todos los escenarios (antes de un commit, en CI).
 */
export function requireData(available, reason) {
  if (available) {
    return
  }

  const message = `Sin datos para ejecutar el escenario: ${reason}`

  if (process.env.E2E_REQUIRE_DATA === '1') {
    throw new Error(`${message} (E2E_REQUIRE_DATA=1 exige ejecutarlo).`)
  }

  test.info().annotations.push({ type: 'sin-datos', description: reason })
  test.skip(true, message)
}
