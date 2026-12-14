import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

import { installInsecureContextCrypto, randomUuid, sha256, shouldInstallInsecureContextCrypto } from './insecureCrypto.js'

function hex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

const lanHttpDev = {
  dev: true,
  mode: 'development',
  isSecureContext: false,
  location: {
    protocol: 'http:',
    hostname: '192.168.1.166',
    port: '5173',
  },
}

function fakeCrypto() {
  return {
    getRandomValues(array) {
      array.fill(1)
      return array
    },
  }
}

describe('sha256', () => {
  it('coincide con los vectores conocidos', () => {
    assert.equal(hex(sha256(new Uint8Array())), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    assert.equal(
      hex(sha256(new TextEncoder().encode('abc'))),
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })
})

describe('installInsecureContextCrypto', () => {
  it('completa subtle.digest y randomUUID en HTTP de LAN en desarrollo', async () => {
    const fake = fakeCrypto()

    assert.equal(shouldInstallInsecureContextCrypto(lanHttpDev), true)
    assert.equal(installInsecureContextCrypto(fake, lanHttpDev), true)

    const digest = new Uint8Array(await fake.subtle.digest('SHA-256', new TextEncoder().encode('abc')))
    assert.equal(hex(digest), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    assert.match(fake.randomUUID(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    assert.equal(randomUuid(fake).startsWith('01010101-0101-4101-'), true)
  })

  it('no reemplaza WebCrypto nativo en un contexto seguro', async () => {
    const nativeDigest = async () => new Uint8Array([9]).buffer
    const nativeUuid = () => 'native-uuid'
    const fake = {
      subtle: { digest: nativeDigest },
      randomUUID: nativeUuid,
      getRandomValues(array) {
        return array
      },
    }
    const secure = {
      ...lanHttpDev,
      isSecureContext: true,
      location: { protocol: 'https:', hostname: 'tdm.example.com', port: '' },
    }

    assert.equal(shouldInstallInsecureContextCrypto(secure), false)
    assert.equal(installInsecureContextCrypto(fake, secure), false)
    assert.equal(fake.subtle.digest, nativeDigest)
    assert.equal(fake.randomUUID, nativeUuid)
  })

  it('no instala el polyfill en producción con APIs nativas', () => {
    const nativeDigest = async () => new ArrayBuffer(0)
    const nativeUuid = () => 'native-uuid'
    const fake = {
      subtle: { digest: nativeDigest },
      randomUUID: nativeUuid,
    }

    assert.equal(
      installInsecureContextCrypto(fake, {
        dev: false,
        mode: 'production',
        isSecureContext: true,
        location: { protocol: 'https:', hostname: 'tdm.example.com', port: '' },
      }),
      false,
    )
    assert.equal(fake.subtle.digest, nativeDigest)
    assert.equal(fake.randomUUID, nativeUuid)
  })

  it('no instala el polyfill en producción sin APIs nativas', () => {
    const fake = fakeCrypto()

    assert.equal(
      installInsecureContextCrypto(fake, {
        dev: false,
        mode: 'production',
        isSecureContext: false,
        location: { protocol: 'http:', hostname: '192.168.1.166', port: '5173' },
      }),
      false,
    )
    assert.equal(fake.subtle, undefined)
    assert.equal(fake.randomUUID, undefined)
  })

  it('no instala el polyfill en el entorno E2E', () => {
    const fake = fakeCrypto()

    assert.equal(
      installInsecureContextCrypto(fake, {
        dev: true,
        mode: 'e2e',
        isSecureContext: true,
        location: { protocol: 'http:', hostname: 'localhost', port: '5174' },
      }),
      false,
    )
    assert.equal(fake.subtle, undefined)
    assert.equal(fake.randomUUID, undefined)
  })

  it('conserva PKCE S256 en la inicialización de Keycloak', () => {
    const source = readFileSync(fileURLToPath(new URL('./keycloak.js', import.meta.url)), 'utf8')
    assert.match(source, /pkceMethod:\s*'S256'/)
    assert.doesNotMatch(source, /pkceMethod:\s*false/)
  })

  it('conserva aleatoriedad segura a partir de getRandomValues', () => {
    let calls = 0
    const cryptoObj = {
      getRandomValues(array) {
        calls += 1
        array.set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])
        return array
      },
    }

    const uuid = randomUuid(cryptoObj)
    assert.equal(calls, 1)
    assert.match(uuid, /^01020304-0506-4708-890a-0b0c0d0e0f10$/)
    assert.equal(uuid.includes('Math.random'), false)
  })
})
