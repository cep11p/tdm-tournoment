/**
 * Motor de mesas. El catálogo `/playing-tables` no entra: sigue disponible
 * con TABLES-3 apagado.
 */
const ENGINE =
  /\/table-allocation(?:\/|$)|\/table-status(?:\/|$)|\/playing-table(?:\/|$)|\/check-in-exception(?:\/|$)|\/playing-tables\/\d+\/failure(?:\/|$)/

export function isAllocationRequest(url) {
  try {
    return ENGINE.test(new URL(url).pathname)
  } catch {
    return ENGINE.test(url)
  }
}

export function watchAllocationTraffic(page) {
  const hits = []

  page.on('request', (request) => {
    if (isAllocationRequest(request.url())) {
      hits.push(`${request.method()} ${request.url()}`)
    }
  })

  return { hits }
}
