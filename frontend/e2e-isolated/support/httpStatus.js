export function assertExpectedStatus(actual, expected, context = 'solicitud directa') {
  const status = Number(actual)
  const wanted = Number(expected)

  if (!Number.isInteger(wanted) || wanted < 100) {
    throw new Error(`El código esperado de ${context} no es válido.`)
  }

  if (status === wanted) {
    return status
  }

  if ((wanted === 401 || wanted === 403) && (status === 404 || status === 422)) {
    throw new Error(
      `${context} respondió ${status}. Un ${status} no demuestra autorización; se esperaba ${wanted}.`,
    )
  }

  throw new Error(`${context} respondió ${status}; se esperaba ${wanted}.`)
}
