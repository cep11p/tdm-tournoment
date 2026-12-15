import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'

import buildFullPath from 'axios/unsafe/core/buildFullPath.js'
import buildURL from 'axios/unsafe/helpers/buildURL.js'
import isAbsoluteURL from 'axios/unsafe/helpers/isAbsoluteURL.js'

import {
  downloadAuthenticatedFile,
  extractDownloadErrorMessage,
  parseContentDispositionFilename,
  resolveAuthorizedDownloadPath,
} from './downloadAuthenticatedFile.js'

const pdfBlob = () => new Blob(['%PDF-1.4 contenido'], { type: 'application/pdf' })

const apiClient = (get) => ({
  defaults: { baseURL: 'http://localhost:8080/api/v1' },
  get,
})

function installDom() {
  const created = []
  const revoked = []
  const anchors = []

  globalThis.URL.createObjectURL = (blob) => {
    const url = `blob:tdm-${created.length + 1}`
    created.push({ url, blob })
    return url
  }
  globalThis.URL.revokeObjectURL = (url) => {
    revoked.push(url)
  }

  globalThis.document = {
    body: {
      appendChild(node) {
        node.parent = this
        return node
      },
    },
    createElement(tag) {
      const node = {
        tag,
        href: '',
        download: '',
        rel: '',
        click() {
          node.clicked = true
        },
        remove() {
          node.removed = true
        },
      }
      anchors.push(node)
      return node
    },
  }

  return { created, revoked, anchors }
}

describe('parseContentDispositionFilename', () => {
  it('lee un nombre convencional', () => {
    assert.equal(
      parseContentDispositionFilename('attachment; filename=grupo-a.pdf'),
      'grupo-a.pdf',
    )
  })

  it('conserva espacios y tildes en un nombre entre comillas', () => {
    assert.equal(
      parseContentDispositionFilename('attachment; filename="Planilla Grupo A.pdf"'),
      'Planilla Grupo A.pdf',
    )
  })

  it('decodifica un nombre UTF-8', () => {
    assert.equal(
      parseContentDispositionFilename("attachment; filename*=UTF-8''Grupo%20Ni%C3%B1os.pdf"),
      'Grupo Niños.pdf',
    )
  })

  it('prioriza filename* cuando también viene filename', () => {
    assert.equal(
      parseContentDispositionFilename(
        'attachment; filename="grupo-a.pdf"; filename*=UTF-8\'\'Planilla%20Ni%C3%B1os.pdf',
      ),
      'Planilla Niños.pdf',
    )
  })

  it('usa el nombre alternativo si falta Content-Disposition', () => {
    assert.equal(parseContentDispositionFilename('', 'planilla-grupo.pdf'), 'planilla-grupo.pdf')
    assert.equal(parseContentDispositionFilename(null, 'planilla-grupo.pdf'), 'planilla-grupo.pdf')
  })
})

const API_BASE_URL = 'http://localhost:8080/api/v1'

function axiosDestination(path, params = { download: 1 }) {
  return buildURL(buildFullPath(API_BASE_URL, path), params)
}

function assertApiDestination(path) {
  const destination = new URL(axiosDestination(path))

  assert.equal(isAbsoluteURL(path), false)
  assert.equal(destination.origin, 'http://localhost:8080')
  assert.equal(destination.pathname, `/api/v1${path}`)
  assert.equal(destination.searchParams.get('download'), '1')
  assert.equal(destination.searchParams.has('access_token'), false)
  assert.equal(destination.searchParams.has('token'), false)
}

describe('resolveAuthorizedDownloadPath', () => {
  it('acepta las rutas relativas de los tres consumidores', () => {
    const paths = [
      '/groups/1/print/pdf',
      '/competitions/2/groups/print/pdf',
      '/team-ties/3/print/pdf',
    ]

    for (const path of paths) {
      assert.equal(resolveAuthorizedDownloadPath(path, apiClient(), { download: 1 }), path)
      assertApiDestination(path)
    }
  })

  it('rechaza una URL absoluta del mismo origen', () => {
    assert.throws(
      () => resolveAuthorizedDownloadPath(
        'http://localhost:8080/api/v1/groups/1/print/pdf?download=1',
        apiClient(),
      ),
      /ruta relativa de la API/,
    )
  })

  it('rechaza una URL absoluta de otro origen', () => {
    assert.throws(
      () => resolveAuthorizedDownloadPath('https://evil.example/groups/1/print/pdf', apiClient()),
      /ruta relativa de la API/,
    )
  })

  it('rechaza URLs relativas al protocolo', () => {
    assert.throws(
      () => resolveAuthorizedDownloadPath('//evil.example/groups/1/print/pdf', apiClient()),
      /ruta relativa de la API/,
    )
    assert.throws(
      () => resolveAuthorizedDownloadPath('//localhost:8080/api/v1/groups/1/print/pdf', apiClient()),
      /ruta relativa de la API/,
    )
  })

  it('rechaza los tres destinos que Axios resolvía hacia un origen externo', () => {
    const cases = [
      'http://localhost:8080//evil.example/steal',
      'http://localhost:8080/api/v1//evil.example/steal',
      'http://localhost:8080/\\evil.example/steal',
    ]

    for (const path of cases) {
      assert.throws(
        () => resolveAuthorizedDownloadPath(path, apiClient()),
        /ruta relativa de la API/,
      )
    }
  })

  it('rechaza barras invertidas y múltiples barras iniciales', () => {
    for (const path of [
      '/groups\\1/print/pdf',
      '/\\evil.example/steal',
      '\\\\evil.example/steal',
      '//groups/1/print/pdf',
      '///groups/1/print/pdf',
      '/groups//1/print/pdf',
    ]) {
      assert.throws(
        () => resolveAuthorizedDownloadPath(path, apiClient()),
        /ruta relativa de la API/,
      )
    }
  })

  it('rechaza segmentos de navegación de directorios', () => {
    for (const path of [
      '/groups/../print/pdf',
      '/groups/./1/print/pdf',
      '/../groups/1/print/pdf',
      '/groups/1/print/pdf/..',
    ]) {
      assert.throws(
        () => resolveAuthorizedDownloadPath(path, apiClient()),
        /ruta relativa de la API/,
      )
    }
  })

  it('rechaza caracteres de control y entradas ambiguas', () => {
    for (const path of [
      '/groups/1/print/pdf\n',
      '/groups/\t1/print/pdf',
      '/groups/1/print/pdf\u0000',
      ' /groups/1/print/pdf',
      '/groups/1/print/pdf ',
      '/groups/1/print/pdf?download=1',
      '/groups/1/print/pdf#fragment',
      'groups/1/print/pdf',
    ]) {
      assert.throws(
        () => resolveAuthorizedDownloadPath(path, apiClient()),
        /ruta relativa de la API/,
      )
    }
  })

  it('rechaza variantes codificadas que alterarían el destino', () => {
    for (const path of [
      '/groups/%2e%2e/print/pdf',
      '/groups/%2e/1/print/pdf',
      '/groups/%2f%2fevil.example/steal',
      '/groups/%5cevil.example/steal',
      '/groups/%252e%252e/print/pdf',
      '/groups/..%2fprint/pdf',
    ]) {
      assert.throws(
        () => resolveAuthorizedDownloadPath(path, apiClient()),
        /ruta relativa de la API/,
      )
    }
  })

  it('rechaza entradas vacías o inválidas', () => {
    for (const path of ['', '   ', null, undefined, 12, {}, []]) {
      assert.throws(
        () => resolveAuthorizedDownloadPath(path, apiClient()),
        /ruta relativa de la API/,
      )
    }
  })
})

describe('downloadAuthenticatedFile', () => {
  let dom

  beforeEach(() => {
    dom = installDom()
  })

  afterEach(() => {
    delete globalThis.document
  })

  it('pide el archivo como blob y descarga con el nombre del encabezado', async () => {
    const calls = []
    const client = apiClient(async (path, config) => {
      calls.push({ path, config })
      return {
        data: pdfBlob(),
        headers: {
          'content-type': 'application/pdf',
          'content-disposition': 'attachment; filename=grupo-a.pdf',
        },
      }
    })

    const result = await downloadAuthenticatedFile('/groups/1/print/pdf', {
      client,
      params: { download: 1 },
      fallbackFilename: 'planilla-grupo.pdf',
    })

    assert.equal(result, true)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].path, '/groups/1/print/pdf')
    assert.equal(calls[0].config.responseType, 'blob')
    assert.deepEqual(calls[0].config.params, { download: 1 })
    assert.equal(calls[0].config.headers.Accept, 'application/pdf')
    assert.equal(dom.anchors[0].download, 'grupo-a.pdf')
    assert.equal(dom.anchors[0].clicked, true)
    assert.equal(dom.anchors[0].removed, true)
    assert.equal(dom.created.length, 1)
    assert.deepEqual(dom.revoked, [dom.created[0].url])
  })

  it('usa el nombre alternativo cuando no hay Content-Disposition', async () => {
    const client = apiClient(async () => ({
      data: pdfBlob(),
      headers: { 'content-type': 'application/pdf' },
    }))

    await downloadAuthenticatedFile('/groups/1/print/pdf', {
      client,
      fallbackFilename: 'planilla-grupo.pdf',
    })

    assert.equal(dom.anchors[0].download, 'planilla-grupo.pdf')
  })

  it('no descarga una respuesta JSON como PDF', async () => {
    const client = apiClient(async () => ({
      data: new Blob([JSON.stringify({ message: 'No autenticado.' })], {
        type: 'application/json',
      }),
      headers: { 'content-type': 'application/json' },
    }))

    await assert.rejects(
      () => downloadAuthenticatedFile('/groups/1/print/pdf', { client }),
      /no es un archivo PDF/,
    )
    assert.equal(dom.created.length, 0)
    assert.equal(dom.anchors.length, 0)
  })

  it('propaga el error de la descarga y deja leer el mensaje JSON', async () => {
    const client = apiClient(async () => {
      const error = new Error('Request failed')
      error.response = {
        status: 422,
        data: new Blob([JSON.stringify({ message: 'Los partidos del round robin aún no fueron generados.' })], {
          type: 'application/json',
        }),
      }
      throw error
    })

    await assert.rejects(
      () => downloadAuthenticatedFile('/groups/1/print/pdf', { client }),
      (error) => {
        assert.equal(error.response.data.message, 'Los partidos del round robin aún no fueron generados.')
        return true
      },
    )
    assert.equal(dom.created.length, 0)
  })

  it('conserva el mensaje de un 403 ya tratado por la autenticación', async () => {
    const error = new Error('No tenés permiso para realizar esta acción.')
    error.isForbidden = true
    error.response = { status: 403, data: { message: 'No autorizado.', code: 'forbidden' } }

    assert.equal(
      await extractDownloadErrorMessage(error),
      'No tenés permiso para realizar esta acción.',
    )
  })

  it('no invoca Axios cuando la ruta de descarga es rechazada', async () => {
    const rejected = [
      'http://localhost:8080//evil.example/steal',
      'http://localhost:8080/api/v1//evil.example/steal',
      'http://localhost:8080/\\evil.example/steal',
      'https://evil.example/groups/1/print/pdf',
      'http://localhost:8080/api/v1/groups/1/print/pdf',
      '//evil.example/groups/1/print/pdf',
      '/groups/../print/pdf',
      '/groups/%2e%2e/print/pdf',
      '',
    ]

    for (const path of rejected) {
      let calls = 0
      const client = apiClient(async () => {
        calls += 1
        return {
          data: pdfBlob(),
          headers: { 'content-type': 'application/pdf' },
        }
      })

      await assert.rejects(
        () => downloadAuthenticatedFile(path, { client, params: { download: 1 } }),
        /ruta relativa de la API/,
      )
      assert.equal(calls, 0)
    }
  })

  it('evita una segunda descarga mientras la primera sigue en curso', async () => {
    let release
    let calls = 0
    const client = apiClient(() => {
      calls += 1
      return new Promise((resolve) => {
        release = () => resolve({
          data: pdfBlob(),
          headers: {
            'content-type': 'application/pdf',
            'content-disposition': 'attachment; filename=grupo-a.pdf',
          },
        })
      })
    })

    const first = downloadAuthenticatedFile('/groups/1/print/pdf', { client })
    const second = await downloadAuthenticatedFile('/groups/1/print/pdf', { client })

    assert.equal(second, false)
    assert.equal(calls, 1)

    release()
    assert.equal(await first, true)
    assert.equal(calls, 1)
  })
})
