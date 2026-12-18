import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  PUBLIC_NETWORK_TITLE,
  PUBLIC_RATE_LIMIT_MESSAGE,
  PUBLIC_RATE_LIMIT_TITLE,
  PUBLIC_SERVER_TITLE,
  publicErrorCopy,
} from './publicErrorCopy.js'

const SUBJECTS = ['tournament', 'competitions', 'competition', 'groups', 'knockout', 'results']

describe('publicErrorCopy', () => {
  it('no presenta un error del servidor como falta de conexión', () => {
    for (const subject of SUBJECTS) {
      const server = publicErrorCopy('server', subject)
      const network = publicErrorCopy('network', subject)

      assert.equal(server.title, PUBLIC_SERVER_TITLE, subject)
      assert.equal(network.title, PUBLIC_NETWORK_TITLE, subject)
      assert.notEqual(server.message, network.message, subject)
      assert.equal(server.message.includes('conexión'), false, subject)
      assert.equal(network.message.includes('conexión'), true, subject)
    }
  })

  it('trata el payload malformado como falla de consulta, no como lista vacía', () => {
    const copy = publicErrorCopy('malformed', 'groups')

    assert.equal(copy.kind, 'malformed')
    assert.equal(copy.title, PUBLIC_SERVER_TITLE)
    assert.equal(copy.message, 'No se pudieron consultar los grupos de esta competencia.')
    assert.equal(copy.tone, 'danger')
  })

  it('conserva el aviso de demasiadas consultas', () => {
    assert.deepEqual(publicErrorCopy('rate_limit', 'knockout'), {
      kind: 'rate_limit',
      tone: 'warning',
      title: PUBLIC_RATE_LIMIT_TITLE,
      message: PUBLIC_RATE_LIMIT_MESSAGE,
    })
  })

  it('mantiene el texto de resultados ya publicado', () => {
    assert.equal(
      publicErrorCopy('server', 'results').message,
      'No se pudieron consultar los resultados de esta competencia.',
    )
  })

  it('no devuelve aviso sin error o con un tema desconocido', () => {
    assert.equal(publicErrorCopy('', 'groups'), null)
    assert.equal(publicErrorCopy(undefined, 'groups'), null)
    assert.equal(publicErrorCopy('server', 'otro'), null)
  })
})
