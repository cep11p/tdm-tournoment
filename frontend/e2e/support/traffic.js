/**
 * Endpoints del motor de asignación. El catálogo `GET /playing-tables` no entra.
 */
const ALLOCATION_API =
  /\/api\/v1\/(?:tournaments\/\d+\/table-allocation(?:\/(?:pause|resume|recalculate))?$|groups\/\d+\/table-status$|groups\/\d+\/playing-table$|groups\/\d+\/check-in-exception$|tournaments\/\d+\/playing-tables\/\d+\/failure$)/

export function isAllocationApiPath(pathname) {
  return ALLOCATION_API.test(pathname)
}

/** Registra las solicitudes a la API desde que se llama. */
export function trackApiRequests(page) {
  const hits = []

  page.on('request', (request) => {
    let path

    try {
      path = new URL(request.url()).pathname
    } catch {
      return
    }

    if (!path.includes('/api/v1/')) {
      return
    }

    hits.push({ method: request.method(), path })
  })

  return {
    hits,
    allocation() {
      return hits.filter((hit) => isAllocationApiPath(hit.path))
    },
  }
}
