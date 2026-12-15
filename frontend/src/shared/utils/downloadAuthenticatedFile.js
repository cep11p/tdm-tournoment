import buildFullPath from 'axios/unsafe/core/buildFullPath.js'
import buildURL from 'axios/unsafe/helpers/buildURL.js'
import isAbsoluteURL from 'axios/unsafe/helpers/isAbsoluteURL.js'

import { extractApiErrorMessage } from './extractApiErrorMessage.js'

const DEFAULT_FALLBACK_FILENAME = 'documento.pdf'

let downloadInFlight = false

function sanitizeFilename(name, fallbackFilename) {
  const cleaned = String(name ?? '')
    .replace(/[/\\]/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()

  return cleaned || fallbackFilename
}

function decodeFilenameValue(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function parseContentDispositionFilename(
  headerValue,
  fallbackFilename = DEFAULT_FALLBACK_FILENAME,
) {
  const header = String(headerValue ?? '')

  if (!header) {
    return fallbackFilename
  }

  const utfMatch = /filename\*\s*=\s*([^;]+)/i.exec(header)

  if (utfMatch) {
    const raw = utfMatch[1].trim().replace(/^["']|["']$/g, '')
    const encoded = raw.includes("''") ? raw.slice(raw.indexOf("''") + 2) : raw
    const decoded = decodeFilenameValue(encoded)

    if (decoded) {
      return sanitizeFilename(decoded, fallbackFilename)
    }
  }

  const quoted = /filename\s*=\s*"((?:\\.|[^"\\])*)"/i.exec(header)

  if (quoted) {
    return sanitizeFilename(quoted[1].replace(/\\"/g, '"'), fallbackFilename)
  }

  const plain = /filename\s*=\s*([^;]+)/i.exec(header)

  if (plain) {
    return sanitizeFilename(plain[1].trim().replace(/^["']|["']$/g, ''), fallbackFilename)
  }

  return fallbackFilename
}

const RELATIVE_API_PATH = /^\/[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*$/
const INVALID_DOWNLOAD_PATH = 'La descarga solo está permitida hacia una ruta relativa de la API.'

function rejectDownloadPath() {
  throw new Error(INVALID_DOWNLOAD_PATH)
}

function hasUnsafeSegment(path) {
  return path.split('/').some((segment, index) => {
    if (index === 0) {
      return segment !== ''
    }

    return segment === '' || /^\.+$/.test(segment)
  })
}

function authorizedApiBase(client) {
  const baseURL = String(client?.defaults?.baseURL || '')

  try {
    const parsed = new URL(baseURL)

    if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
      rejectDownloadPath()
    }

    return { baseURL, parsed }
  } catch (error) {
    if (error?.message === INVALID_DOWNLOAD_PATH) {
      throw error
    }

    rejectDownloadPath()
  }
}

function assertAxiosDestination(path, client, params) {
  const { baseURL, parsed } = authorizedApiBase(client)

  if (isAbsoluteURL(path)) {
    rejectDownloadPath()
  }

  const fullPath = buildFullPath(baseURL, path)
  const effective = buildURL(fullPath, params)

  if (isAbsoluteURL(path) || fullPath === path || effective === path) {
    rejectDownloadPath()
  }

  let destination
  let withParams

  try {
    destination = new URL(fullPath)
    withParams = new URL(effective)
  } catch {
    rejectDownloadPath()
  }

  const prefix = parsed.pathname.replace(/\/+$/, '')
  const expectedPath = `${prefix}${path}`

  if (
    destination.origin !== parsed.origin
    || withParams.origin !== parsed.origin
    || destination.pathname !== expectedPath
    || withParams.pathname !== expectedPath
    || destination.search !== ''
    || destination.hash !== ''
    || withParams.hash !== ''
    || destination.username
    || destination.password
    || withParams.username
    || withParams.password
    || !destination.pathname.startsWith(`${prefix}/`)
    || !withParams.pathname.startsWith(`${prefix}/`)
  ) {
    rejectDownloadPath()
  }
}

export function resolveAuthorizedDownloadPath(path, client, params) {
  if (
    typeof path !== 'string'
    || !RELATIVE_API_PATH.test(path)
    || hasUnsafeSegment(path)
    || path.includes('//')
    || path.includes('\\')
    || /[\u0000-\u001f\u007f]/.test(path)
  ) {
    rejectDownloadPath()
  }

  assertAxiosDestination(path, client, params)

  return path
}

function headerValue(headers, name) {
  if (!headers) {
    return ''
  }

  if (typeof headers.get === 'function') {
    return headers.get(name) ?? ''
  }

  return headers[name] ?? headers[name.toLowerCase()] ?? ''
}

async function isPdfBlob(blob, contentType) {
  const type = String(contentType || blob?.type || '').toLowerCase()

  if (type.includes('application/json') || type.includes('text/')) {
    return false
  }

  if (!blob || typeof blob.slice !== 'function') {
    return false
  }

  const signature = await blob.slice(0, 5).text()

  return signature.startsWith('%PDF')
}

async function normalizeBlobError(error) {
  const data = error?.response?.data

  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    try {
      error.response.data = JSON.parse(await data.text())
    } catch {
      // El cuerpo no es JSON; el mensaje de respaldo alcanza.
    }
  }

  return error
}

export async function extractDownloadErrorMessage(
  error,
  fallback = 'No se pudo descargar el PDF.',
) {
  await normalizeBlobError(error)

  return extractApiErrorMessage(error, fallback)
}

function triggerBrowserDownload(blob, filename) {
  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')

  anchor.href = objectUrl
  anchor.download = filename
  anchor.rel = 'noopener'

  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(objectUrl)
}

export async function downloadAuthenticatedFile(path, options = {}) {
  if (downloadInFlight) {
    return false
  }

  downloadInFlight = true

  try {
    const fallbackFilename = options.fallbackFilename || DEFAULT_FALLBACK_FILENAME
    const client = options.client

    if (!client || typeof client.get !== 'function') {
      throw new Error('La descarga necesita el cliente HTTP autenticado.')
    }

    const requestPath = resolveAuthorizedDownloadPath(path, client, options.params)
    const response = await client.get(requestPath, {
      params: options.params,
      responseType: 'blob',
      headers: {
        Accept: 'application/pdf',
      },
    })

    const blob = response.data
    const contentType = headerValue(response.headers, 'content-type')

    if (!(await isPdfBlob(blob, contentType))) {
      throw new Error('La respuesta no es un archivo PDF.')
    }

    const filename = parseContentDispositionFilename(
      headerValue(response.headers, 'content-disposition'),
      fallbackFilename,
    )
    const pdfBlob = blob.type === 'application/pdf'
      ? blob
      : new Blob([blob], { type: 'application/pdf' })

    triggerBrowserDownload(pdfBlob, filename)

    return true
  } catch (error) {
    await normalizeBlobError(error)
    throw error
  } finally {
    downloadInFlight = false
  }
}
